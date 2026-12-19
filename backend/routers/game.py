from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import JSONResponse
from schemas.game import ProductCreateRequest, GameSyncRequest, WithdrawRequest
from tortoise.transactions import in_transaction
from helpers.game import FRONTEND_ITEMS_DIR, safe_stem, build_delta_qty, find_first_active_slot, get_or_create_state, \
    get_products_map, resolve_safe_item_path
from constants.game import MAX_IMAGE_BYTES, ALLOWED_EXTENSIONS, INITIAL_BATCH_QTY, DEFAULT_IMAGE_URL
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


@router.post("/products/image")
async def upload_product_image(file: UploadFile = File(...)):
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Разрешены только .webp, .png, .jpg, .jpeg")

    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Файл пустой")
    if len(content) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=400, detail="Файл слишком большой (максимум 2 МБ)")

    FRONTEND_ITEMS_DIR.mkdir(parents=True, exist_ok=True)
    target_name = f"{safe_stem(file.filename)}{ext}"
    target_path = (FRONTEND_ITEMS_DIR / target_name).resolve()
    if target_path.parent != FRONTEND_ITEMS_DIR.resolve():
        raise HTTPException(status_code=400, detail="Некорректное имя файла")

    target_path.write_bytes(content)
    return JSONResponse({"image_url": f"/items/{target_name}"})


@router.get("/state")
async def get_game_state(state_id: int = 1):
    state = await get_or_create_state(state_id)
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
        state = await get_or_create_state(state_id)
        products = await get_products_map()

        state.money = payload.money
        state.player_wallet = payload.playerWallet
        state.current_day = payload.currentDay
        state.day_minutes = payload.dayMinutes
        state.sim_auto_restock = payload.simAutoRestock
        await state.save()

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

            if slot_data.newOperations:
                ops_to_create = [
                    SlotOperation(
                        slot_id=slot.id,
                        product_id=products[op.itemName].id if op.itemName and op.itemName in products else None,
                        game_day=op.gameDay,
                        game_time=op.gameTime,
                        op_type=op.type,
                        qty=op.qty,
                        delta_qty=build_delta_qty(op),
                        unit_price=op.unitPrice,
                        old_price=op.oldPrice,
                        new_price=op.newPrice,
                        delta_money=op.deltaMoney,
                        summary=op.summary,
                    )
                    for op in reversed(slot_data.newOperations)
                ]
                await SlotOperation.bulk_create(ops_to_create)
                saved_ops_count += len(ops_to_create)

        return {
            "status": "ok",
            "syncedAt": datetime.now(timezone.utc).isoformat(),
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

        target_slot = await find_first_active_slot(state.id, preferred_slot_id=payload.slot_id)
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
        state = await get_or_create_state(state_id)
        slot_ids = list(await Slot.filter(game_state_id=state.id).values_list("id", flat=True))
        if slot_ids:
            await SlotOperation.filter(slot_id__in=slot_ids).delete()
            await SlotInventory.filter(slot_id__in=slot_ids).delete()
            await DemandAdaptation.filter(slot_id__in=slot_ids).delete()

        state.money = 800
        state.player_wallet = 0
        state.current_day = 1
        state.day_minutes = 0
        state.sim_auto_restock = True
        await state.save()

        for slot_id in (1, 2, 3):
            slot = await Slot.get_or_none(id=slot_id, game_state_id=state.id) or await Slot.create(
                id=slot_id, game_state_id=state.id
            )
            slot.slot_type = SlotType.EMPTY
            slot.cashiers = 0
            slot.stock = 0
            slot.revenue = 0
            slot.selling = False
            slot.adaptation_reset_day = 1
            slot.adaptation_reset_time = "08:00"
            await slot.save()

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


@router.get("/products")
async def list_products():
    products = await get_products_map(active_only=True)
    return [
        {
            "id": p.id,
            "name": p.name,
            "base_price": p.base_price,
            "image_url": p.image_url or DEFAULT_IMAGE_URL,
        }
        for p in products.values()
    ]


@router.delete("/products/{product_id}")
async def delete_product(
        product_id: int,
        state_id: int = 1,
        game_day: int = 1,
        game_time: str = "08:00",
):
    async with in_transaction():
        product = await Product.get_or_none(id=product_id)
        if not product:
            raise HTTPException(status_code=404, detail="Товар не найден")

        slot_ids = list(await Slot.filter(game_state_id=state_id).values_list("id", flat=True))
        if slot_ids:
            await SlotInventory.filter(slot_id__in=slot_ids, product_id=product.id).delete()
            await DemandAdaptation.filter(slot_id__in=slot_ids, product_id=product.id).delete()

        product.is_active = False
        await product.save(update_fields=["is_active"])

        candidate = resolve_safe_item_path(product.image_url)
        if candidate and candidate.exists():
            candidate.unlink(missing_ok=True)

        first_active_slot = await find_first_active_slot(state_id)
        if first_active_slot:
            await SlotOperation.create(
                slot_id=first_active_slot.id,
                product_id=product.id,
                game_day=game_day,
                game_time=game_time,
                op_type=OperationType.PRICE_CHANGE,
                delta_money=0,
                summary=f"Удалён товар «{product.name}» из каталога",
            )

    return {"status": "ok", "id": product_id}


@router.post("/products", status_code=201)
async def create_product(payload: ProductCreateRequest, state_id: int = 1):
    clean_name = payload.name.strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="Название товара не может быть пустым")

    clean_image = (payload.image_url or DEFAULT_IMAGE_URL).strip() or DEFAULT_IMAGE_URL

    async with in_transaction():
        existing = await Product.get_or_none(name=clean_name)
        if existing:
            if existing.is_active:
                raise HTTPException(status_code=409, detail="Товар с таким названием уже существует")
            existing.is_active = True
            existing.base_price = payload.base_price
            existing.image_url = clean_image
            await existing.save()
            product = existing
        else:
            product = await Product.create(
                name=clean_name,
                base_price=payload.base_price,
                image_url=clean_image,
                is_active=True,
            )

        slots = await Slot.filter(game_state_id=state_id).order_by("id")
        for slot in slots:
            qty = payload.initial_qty if slot.slot_type != SlotType.EMPTY else 0
            await SlotInventory.get_or_create(
                slot_id=slot.id,
                product_id=product.id,
                defaults={"qty": qty, "price": payload.base_price},
            )
            await DemandAdaptation.get_or_create(
                slot_id=slot.id,
                product_id=product.id,
                defaults={"sales_count": 0},
            )

        first_active_slot = next((s for s in slots if s.slot_type != SlotType.EMPTY), None)
        if first_active_slot:
            await SlotOperation.create(
                slot_id=first_active_slot.id,
                product_id=product.id,
                game_day=1,
                game_time="08:00",
                op_type=OperationType.PRICE_CHANGE,
                delta_qty=payload.initial_qty if payload.initial_qty > 0 else None,
                new_price=payload.base_price,
                delta_money=0,
                summary=f"Добавлен новый товар «{product.name}» (цена {payload.base_price}, старт +{payload.initial_qty})",
            )

    return {
        "id": product.id,
        "name": product.name,
        "base_price": product.base_price,
        "image_url": product.image_url,
    }
