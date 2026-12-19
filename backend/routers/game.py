from __future__ import annotations

from datetime import datetime
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from tortoise.transactions import in_transaction

from models.game import (
    DemandAdaptation,
    GameState,
    OperationType,
    Product,
    Slot,
    SlotInventory,
    SlotOperation,
    SlotType,
)

router = APIRouter(prefix="/api", tags=["api"])

DEFAULT_PRODUCTS = [
    ("Вода", 20),
    ("Кофе", 35),
    ("Снек", 25),
    ("Шоколад", 30),
    ("Хлеб", 10),
    ("Чай", 20),
    ("Консервы", 25),
    ("Сыр", 35),
    ("Рис", 30),
    ("Яйца", 20),
]


async def get_products_map() -> dict[str, Product]:
    rows = await Product.all()
    if not rows:
        await Product.bulk_create([
            Product(name=name, base_price=price) for name, price in DEFAULT_PRODUCTS
        ])
        rows = await Product.all()
    return {p.name: p for p in rows}
class InventorySyncItem(BaseModel):
    name: str
    qty: int = Field(ge=0)
    price: int = Field(ge=1)


class OperationSyncItem(BaseModel):
    id: str | None = None
    timestamp: datetime | None = None
    gameDay: int = Field(ge=1)
    gameTime: str = Field(min_length=4, max_length=5)
    type: OperationType
    itemName: str | None = None
    qty: int | None = None
    deltaQty: int | None = None
    unitPrice: int | None = None
    oldPrice: int | None = None
    newPrice: int | None = None
    deltaMoney: int = 0
    summary: str = Field(max_length=255)


class DemandAdaptationSync(BaseModel):
    salesByItem: dict[str, int] = Field(default_factory=dict)
    resetAtDay: int = Field(default=1, ge=1)
    resetAtTime: str = Field(default="08:00", max_length=5)


class SlotSyncItem(BaseModel):
    id: int = Field(ge=1, le=3)
    type: SlotType = SlotType.EMPTY
    cashiers: int = Field(ge=0, default=0)
    stock: int = Field(ge=0, default=0)
    revenue: int = Field(ge=0, default=0)
    selling: bool = False
    inventory: dict[str, InventorySyncItem] = Field(default_factory=dict)
    demandAdaptation: DemandAdaptationSync | None = None
    newOperations: list[OperationSyncItem] = Field(default_factory=list)

class GameSyncRequest(BaseModel):
    money: int = Field(ge=0)
    playerWallet: int = Field(ge=0)
    currentDay: int = Field(ge=1)
    dayMinutes: int = Field(ge=0, le=720)
    simAutoRestock: bool = True
    slots: list[SlotSyncItem] = Field(default_factory=list)


class WithdrawRequest(BaseModel):
    amount: int = Field(gt=0)
    slot_id: int | None = Field(default=None, ge=1, le=3)
    game_day: int = Field(default=1, ge=1)
    game_time: str = Field(default="08:00", max_length=5)


@router.get("/state")
async def get_game_state(state_id: int = 1):
    state = await GameState.get_or_none(id=state_id)
    if not state:
        state = await GameState.create(id=state_id)

    products = {p.name: p for p in await Product.all()}
    slots = await Slot.filter(game_state_id=state.id).order_by("id")

    result_slots = []
    for slot in slots:
        inv_rows = await SlotInventory.filter(slot_id=slot.id).select_related("product")
        adapt_rows = await DemandAdaptation.filter(slot_id=slot.id).select_related("product")
        ops = await SlotOperation.filter(slot_id=slot.id).select_related("product").order_by("-id").limit(1000)

        inventory_map = {
            row.product.name: {
                "name": row.product.name,
                "qty": row.qty,
                "price": row.price,
            }
            for row in inv_rows
        }
        sales_map = {name: 0 for name in products}
        for row in adapt_rows:
            sales_map[row.product.name] = row.sales_count

        result_slots.append({
            "id": slot.id,
            "type": slot.slot_type.value,
            "cashiers": slot.cashiers,
            "stock": slot.stock,
            "revenue": slot.revenue,
            "selling": slot.selling,
            "inventory": inventory_map,
            "demandAdaptation": {
                "salesByItem": sales_map,
                "resetAtDay": slot.adaptation_reset_day,
                "resetAtTime": slot.adaptation_reset_time,
            },
            "history": [
                {
                    "id": str(op.id),
                    "gameDay": op.game_day,
                    "gameTime": op.game_time,
                    "type": op.op_type.value,
                    "itemName": op.product.name if op.product else None,
                    "qty": op.qty,
                    "deltaQty": op.delta_qty,
                    "unitPrice": op.unit_price,
                    "oldPrice": op.old_price,
                    "newPrice": op.new_price,
                    "deltaMoney": op.delta_money,
                    "summary": op.summary,
                }
                for op in ops
            ],
        })

    return {
        "money": state.money,
        "playerWallet": state.player_wallet,
        "currentDay": state.current_day,
        "dayMinutes": state.day_minutes,
        "simAutoRestock": state.sim_auto_restock,
        "slots": result_slots,
    }


@router.put("/sync")
async def sync_game_state(payload: GameSyncRequest, state_id: int = 1):
    async with in_transaction():
        state = await GameState.get_or_none(id=state_id)
        if not state:
            state = await GameState.create(id=state_id)
        products = await get_products_map()
        state.money = payload.money
        state.player_wallet = payload.playerWallet
        state.current_day = payload.currentDay
        state.day_minutes = payload.dayMinutes
        state.sim_auto_restock = payload.simAutoRestock
        await state.save()

        products = {p.name: p for p in await Product.all()}
        saved_ops_count = 0

        for slot_data in payload.slots:
            slot = await Slot.get_or_none(id=slot_data.id, game_state_id=state.id)
            if not slot:
                slot = await Slot.create(id=slot_data.id, game_state_id=state.id)

            slot.slot_type = slot_data.type
            slot.cashiers = slot_data.cashiers
            slot.stock = slot_data.stock
            slot.revenue = slot_data.revenue
            slot.selling = slot_data.selling

            if slot_data.demandAdaptation:
                slot.adaptation_reset_day = slot_data.demandAdaptation.resetAtDay
                slot.adaptation_reset_time = slot_data.demandAdaptation.resetAtTime

            await slot.save()

            # Остатки и цены
            for prod_name, inv_item in slot_data.inventory.items():
                product = products.get(prod_name)
                if not product:
                    continue
                inv_row, _ = await SlotInventory.get_or_create(
                    slot_id=slot.id,
                    product_id=product.id,
                    defaults={"qty": inv_item.qty, "price": inv_item.price},
                )
                inv_row.qty = inv_item.qty
                inv_row.price = inv_item.price
                await inv_row.save()

            # Независимая адаптация спроса
            if slot_data.demandAdaptation:
                for prod_name, sales_count in slot_data.demandAdaptation.salesByItem.items():
                    product = products.get(prod_name)
                    if not product:
                        continue
                    adapt_row, _ = await DemandAdaptation.get_or_create(
                        slot_id=slot.id,
                        product_id=product.id,
                        defaults={"sales_count": max(0, sales_count)},
                    )
                    adapt_row.sales_count = max(0, sales_count)
                    await adapt_row.save()

            # Новые операции батчем (в обратном порядке, чтобы сохранить хронологию)
            if slot_data.newOperations:
                ops_to_create = []
                for op in reversed(slot_data.newOperations):
                    product = products.get(op.itemName) if op.itemName else None
                    delta_qty = op.deltaQty
                    if delta_qty is None and op.qty is not None:
                        if op.type == OperationType.PURCHASE:
                            delta_qty = op.qty
                        elif op.type == OperationType.SALE:
                            delta_qty = -op.qty

                    ops_to_create.append(
                        SlotOperation(
                            slot_id=slot.id,
                            product_id=product.id if product else None,
                            game_day=op.gameDay,
                            game_time=op.gameTime,
                            op_type=op.type,
                            qty=op.qty,
                            delta_qty=delta_qty,
                            unit_price=op.unitPrice,
                            old_price=op.oldPrice,
                            new_price=op.newPrice,
                            delta_money=op.deltaMoney,
                            summary=op.summary,
                        )
                    )
                await SlotOperation.bulk_create(ops_to_create)
                saved_ops_count += len(ops_to_create)

        return {
            "status": "ok",
            "syncedAt": datetime.utcnow().isoformat(),
            "savedOperations": saved_ops_count,
        }


@router.post("/withdraw")
async def withdraw_to_player(payload: WithdrawRequest, state_id: int = 1):
    async with in_transaction():
        state = await GameState.get_or_none(id=state_id)
        if not state:
            raise HTTPException(status_code=404, detail="GameState not found")

        if payload.amount > state.money:
            raise HTTPException(status_code=400, detail="Недостаточно денег в кассе магазина")

        state.money -= payload.amount
        state.player_wallet += payload.amount
        await state.save()

        target_slot = None
        if payload.slot_id is not None:
            target_slot = await Slot.filter(id=payload.slot_id, game_state_id=state.id).exclude(
                slot_type=SlotType.EMPTY
            ).first()
        if not target_slot:
            target_slot = await Slot.filter(game_state_id=state.id).exclude(
                slot_type=SlotType.EMPTY
            ).order_by("id").first()

        if target_slot:
            await SlotOperation.create(
                slot_id=target_slot.id,
                game_day=payload.game_day,
                game_time=payload.game_time,
                op_type=OperationType.WITHDRAW,
                delta_money=-payload.amount,
                summary=f"Вывод владельцу: {payload.amount} (из кассы магазина в карман)",
            )

        return {
            "money": state.money,
            "playerWallet": state.player_wallet,
        }

@router.post("/reset")
async def reset_game_state(state_id: int = 1):
    async with in_transaction():
        state = await GameState.get_or_none(id=state_id)
        if not state:
            state = await GameState.create(id=state_id)

        products = await get_products_map()
        slot_ids = list(
            await Slot.filter(game_state_id=state.id).values_list("id", flat=True)
        )
        if slot_ids:
            await SlotOperation.filter(slot_id__in=slot_ids).delete()
            await SlotInventory.filter(slot_id__in=slot_ids).delete()
            await DemandAdaptation.filter(slot_id__in=slot_ids).delete()

        state.money = 2500
        state.player_wallet = 0
        state.current_day = 1
        state.day_minutes = 0
        state.sim_auto_restock = True
        await state.save()

        slot1 = await Slot.get_or_none(id=1, game_state_id=state.id)
        if not slot1:
            slot1 = await Slot.create(id=1, game_state_id=state.id)
        slot1.slot_type = SlotType.STALL
        slot1.cashiers = 1
        slot1.stock = 5 * len(products)
        slot1.revenue = 0
        slot1.selling = False
        slot1.adaptation_reset_day = 1
        slot1.adaptation_reset_time = "08:00"
        await slot1.save()

        for slot_id in (2, 3):
            slot = await Slot.get_or_none(id=slot_id, game_state_id=state.id)
            if slot:
                slot.slot_type = SlotType.EMPTY
                slot.cashiers = 0
                slot.stock = 0
                slot.revenue = 0
                slot.selling = False
                slot.adaptation_reset_day = 1
                slot.adaptation_reset_time = "08:00"
                await slot.save()

        for product in products.values():
            await SlotInventory.create(slot_id=slot1.id, product_id=product.id, qty=5, price=product.base_price)
            await DemandAdaptation.create(slot_id=slot1.id, product_id=product.id, sales_count=0)

        await SlotOperation.create(
            slot_id=slot1.id,
            game_day=1,
            game_time="08:00",
            op_type=OperationType.BUILD,
            delta_qty=5 * len(products),
            delta_money=0,
            summary="Стартовый ларёк (начальный товар +5 каждого)",
        )

        return {"status": "ok"}



@router.post("/slots/{slot_id}/adaptation/reset")
async def reset_slot_adaptation(
    slot_id: int,
    game_day: int = 1,
    game_time: str = "08:00",
    state_id: int = 1,
):
    async with in_transaction():
        slot = await Slot.get_or_none(id=slot_id, game_state_id=state_id)
        if not slot or slot.slot_type == SlotType.EMPTY:
            raise HTTPException(status_code=404, detail="Активный слот не найден")

        await DemandAdaptation.filter(slot_id=slot.id).update(sales_count=0)
        slot.adaptation_reset_day = game_day
        slot.adaptation_reset_time = game_time
        await slot.save()

        await SlotOperation.create(
            slot_id=slot.id,
            game_day=game_day,
            game_time=game_time,
            op_type=OperationType.ADAPTATION_RESET,
            delta_money=0,
            summary="Сброшена адаптация спроса (веса товаров выровнены)",
        )

        return {"status": "ok", "slotId": slot.id}
