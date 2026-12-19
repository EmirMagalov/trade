from enum import Enum
from tortoise import fields, models


class SlotType(str, Enum):
    EMPTY = "empty"
    STALL = "stall"
    SHOP = "shop"


class OperationType(str, Enum):
    SALE = "sale"
    PURCHASE = "purchase"
    BUILD = "build"
    UPGRADE = "upgrade"
    STAFF_HIRE = "staff_hire"
    SALARY = "salary"
    PRICE_CHANGE = "price_change"
    WITHDRAW = "withdraw"
    ADAPTATION_RESET = "adaptation_reset"
    DELIVERY_FAILED = "delivery_failed"


class GameState(models.Model):
    """Глобальное состояние игры (одна запись на сессию/игрока)."""

    id = fields.IntField(pk=True)
    money = fields.IntField(default=800)  # оборотные деньги магазина
    player_wallet = fields.IntField(default=0)  # личный кошелёк игрока (отдельно от кассы)
    current_day = fields.IntField(default=1)
    day_minutes = fields.IntField(default=0)  # 0..720 (08:00–20:00)
    sim_auto_restock = fields.BooleanField(default=True)
    updated_at = fields.DatetimeField(auto_now=True)

    class Meta:
        table = "game_states"


class Product(models.Model):
    """Справочник товаров (ITEMS_CATALOG)."""

    id = fields.IntField(pk=True)
    name = fields.CharField(max_length=64, unique=True)
    base_price = fields.IntField()
    image_url = fields.CharField(max_length=255, default="/items/default.webp")
    is_active = fields.BooleanField(default=True)

    class Meta:
        table = "products"


class Slot(models.Model):
    """Торговая точка / слот (1..3)."""

    id = fields.IntField(pk=True)  # 1, 2, 3
    game_state = fields.ForeignKeyField("models.GameState", related_name="slots", on_delete=fields.CASCADE)
    slot_type = fields.CharEnumField(enum_type=SlotType, max_length=16, default=SlotType.EMPTY)
    cashiers = fields.IntField(default=0)
    stock = fields.IntField(default=0)
    revenue = fields.IntField(default=0)
    selling = fields.BooleanField(default=False)
    adaptation_reset_day = fields.IntField(default=1)
    adaptation_reset_time = fields.CharField(max_length=5, default="08:00")

    class Meta:
        table = "slots"


class SlotInventory(models.Model):
    """Остаток и текущая цена конкретного товара в слоте."""

    id = fields.IntField(pk=True)
    slot = fields.ForeignKeyField("models.Slot", related_name="inventory_items", on_delete=fields.CASCADE)
    product = fields.ForeignKeyField("models.Product", related_name="slot_inventories", on_delete=fields.CASCADE)
    qty = fields.IntField(default=0)
    price = fields.IntField()

    class Meta:
        table = "slot_inventory"
        unique_together = (("slot", "product"),)


class DemandAdaptation(models.Model):
    """Накопленная адаптация спроса по товару (не завязана на лимит истории)."""

    id = fields.IntField(pk=True)
    slot = fields.ForeignKeyField("models.Slot", related_name="demand_adaptations", on_delete=fields.CASCADE)
    product = fields.ForeignKeyField("models.Product", related_name="demand_adaptations", on_delete=fields.CASCADE)
    sales_count = fields.IntField(default=0)  # вес = 1 + sales_count

    class Meta:
        table = "demand_adaptations"
        unique_together = (("slot", "product"),)


class SlotOperation(models.Model):
    """Журнал операций точки (продажи, закупки, стройка, вывод владельцу, ошибки)."""

    id = fields.IntField(pk=True)
    slot = fields.ForeignKeyField("models.Slot", related_name="operations", on_delete=fields.CASCADE)
    product = fields.ForeignKeyField(
        "models.Product",
        related_name="operations",
        null=True,
        on_delete=fields.SET_NULL,
    )
    game_day = fields.IntField()
    game_time = fields.CharField(max_length=5)  # HH:MM
    op_type = fields.CharEnumField(enum_type=OperationType, max_length=24)
    qty = fields.IntField(null=True)
    delta_qty = fields.IntField(null=True)
    unit_price = fields.IntField(null=True)
    old_price = fields.IntField(null=True)
    new_price = fields.IntField(null=True)
    delta_money = fields.IntField(default=0)
    summary = fields.CharField(max_length=255)
    created_at = fields.DatetimeField(auto_now_add=True)

    class Meta:
        table = "slot_operations"
        indexes = (
            ("slot_id", "game_day"),
            ("slot_id", "op_type"),

        )
