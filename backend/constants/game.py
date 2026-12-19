from pathlib import Path

FRONTEND_ITEMS_DIR = Path(__file__).resolve().parents[2] / "frontend" / "public" / "items"
DEFAULT_IMAGE_URL = "/items/default.webp"
ALLOWED_EXTENSIONS = {
    ".webp": "image/webp",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
}
MAX_IMAGE_BYTES = 2 * 1024 * 1024  # 2 МБ
INITIAL_BATCH_QTY = 5

DEFAULT_PRODUCTS = [
    {"name": "Вода", "base_price": 20, "image_url": "/items/water.webp"},
    {"name": "Кофе", "base_price": 35, "image_url": "/items/coffee.webp"},
    {"name": "Снек", "base_price": 25, "image_url": "/items/snack.webp"},
    {"name": "Шоколад", "base_price": 30, "image_url": "/items/chocolate.webp"},
    {"name": "Хлеб", "base_price": 10, "image_url": "/items/bread.webp"},
    {"name": "Чай", "base_price": 20, "image_url": "/items/tea.webp"},
    {"name": "Консервы", "base_price": 25, "image_url": "/items/canned.webp"},
    {"name": "Сыр", "base_price": 35, "image_url": "/items/cheese.webp"},
    {"name": "Рис", "base_price": 30, "image_url": "/items/rice.webp"},
    {"name": "Яйца", "base_price": 20, "image_url": "/items/eggs.webp"},
]
DEFAULT_IMAGE_URLS = {item["image_url"] for item in DEFAULT_PRODUCTS} | {DEFAULT_IMAGE_URL}