from pydantic import BaseModel, Field
from datetime import datetime
from models.game import OperationType, SlotType
from constants.game import DEFAULT_IMAGE_URL
class InventorySyncItem(BaseModel):
    name: str
    qty: int = Field(ge=0)
    price: int = Field(ge=1)


class ProductCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    base_price: int = Field(ge=1)
    image_url: str = Field(default=DEFAULT_IMAGE_URL, max_length=255)
    initial_qty: int = Field(default=0, ge=0)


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
