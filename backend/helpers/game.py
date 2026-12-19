import re
from pathlib import Path
from models.game import (
    GameState,
    OperationType,
    Product,
    Slot,
    SlotType,
)
from schemas.game import OperationSyncItem
from constants.game import FRONTEND_ITEMS_DIR,DEFAULT_IMAGE_URLS,DEFAULT_PRODUCTS

def safe_stem(filename: str) -> str:
    stem = Path(filename or "item").stem.lower()
    stem = re.sub(r"[^a-z0-9_-]+", "_", stem).strip("_")
    return stem or "item"


def resolve_safe_item_path(image_url: str | None) -> Path | None:
    img = (image_url or "").strip()
    if not img.startswith("/items/") or img in DEFAULT_IMAGE_URLS:
        return None
    filename = Path(img).name
    root = FRONTEND_ITEMS_DIR.resolve()
    candidate = (root / filename).resolve()
    return candidate if candidate.parent == root else None


async def get_or_create_state(state_id: int) -> GameState:
    state = await GameState.get_or_none(id=state_id)
    return state or await GameState.create(id=state_id)


async def seed_products() -> None:
    for item in DEFAULT_PRODUCTS:
        product, created = await Product.get_or_create(
            name=item["name"],
            defaults={
                "base_price": item["base_price"],
                "image_url": item["image_url"],
            },
        )
        if not created and not product.image_url:
            product.image_url = item["image_url"]
            await product.save(update_fields=["image_url"])


async def get_products_map(*, active_only: bool = False) -> dict[str, Product]:
    qs = Product.filter(is_active=True) if active_only else Product.all()
    rows = await qs.order_by("id")
    if not rows:
        await seed_products()
        rows = await (Product.filter(is_active=True) if active_only else Product.all()).order_by("id")
    return {p.name: p for p in rows}


async def find_first_active_slot(state_id: int, preferred_slot_id: int | None = None) -> Slot | None:
    if preferred_slot_id is not None:
        slot = await Slot.filter(id=preferred_slot_id, game_state_id=state_id).exclude(
            slot_type=SlotType.EMPTY
        ).first()
        if slot:
            return slot
    return await Slot.filter(game_state_id=state_id).exclude(
        slot_type=SlotType.EMPTY
    ).order_by("id").first()


def build_delta_qty(op: OperationSyncItem) -> int | None:
    if op.deltaQty is not None or op.qty is None:
        return op.deltaQty
    if op.type == OperationType.PURCHASE:
        return op.qty
    if op.type == OperationType.SALE:
        return -op.qty
    return None
