import os

from fastapi import FastAPI
from starlette.middleware.cors import CORSMiddleware
from tortoise.contrib.fastapi import register_tortoise

from routers.game import router

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(router)
DATABASE_URL = os.getenv("DATABASE_URL", "sqlite://./trade_game.db")
register_tortoise(
    app,
    db_url=DATABASE_URL,  # при необходимости замени на postgres://...
    modules={"models": ["models.game"]},
    generate_schemas=True,
    add_exception_handlers=True,
)