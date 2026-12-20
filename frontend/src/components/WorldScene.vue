<script setup>
import {computed, nextTick, onBeforeUnmount, ref, watch} from 'vue'
import {useGameStore} from '@/scripts/useGameStore'

const game = useGameStore()
const activeSlotId = ref(null)
const hoveredSlotId = ref(null)
const dismissedHoverSlotId = ref(null)
const selectedSlotId = ref(null)
const slotZoneRefs = new Map()
let hoverCloseTimer = null

// Состояние панели склада (по аналогии со слотами)
const warehouseHovered = ref(false)
const warehouseActive = ref(false)
const dismissedWarehouseHover = ref(false)
const warehouseZoneRef = ref(null)
let warehouseHoverTimer = null

// Поиск и фильтры по товарам
const itemSearch = ref('')
const itemStockFilter = ref('all') // all | in_stock | low | out
const slotDetailsRef = ref(null)

// Форма добавления нового товара
const newProductName = ref('')
const newProductPrice = ref(25)
const newProductQty = ref(0)
const newProductImage = ref('/items/default.webp')
const newProductImageFile = ref(null)
const newProductImagePreview = ref('')
const fileInputRef = ref(null)
const isAddingProduct = ref(false)
const deletingProductName = ref('')

// Поиск и фильтры по операциям
const opSearch = ref('')
const opTypeFilter = ref('all') // all | sale | purchase | build_upgrade | price_change | withdraw | adaptation_reset | delivery_failed
const selectedDay = ref('all') // 'all' | number

const selectedSlot = computed(() =>
    game.slots.find((s) => s.id === selectedSlotId.value && s.type !== 'empty') || game.slots[0]
)
const activeSlots = computed(() =>
    game.slots
        .filter((s) => s.type !== 'empty')
        .sort((a, b) => a.id - b.id)
)

const warehouseCatalog = computed(() => {
  if (Array.isArray(game.catalog) && game.catalog.length) {
    return game.catalog.map((p) => ({
      name: p.name,
      price: p.base_price,
      image: p.image_url || '/items/default.webp'
    }))
  }

  const map = new Map()
  for (const slot of game.slots || []) {
    for (const item of Object.values(slot.inventory || {})) {
      if (!map.has(item.name)) {
        map.set(item.name, {
          name: item.name,
          price: item.price,
          image: item.imageUrl || item.image_url || '/items/default.webp'
        })
      }
    }
  }
  return [...map.values()]
})

function handleImageFileChange(event) {
  const file = event.target.files?.[0] || null
  if (newProductImagePreview.value) {
    URL.revokeObjectURL(newProductImagePreview.value)
    newProductImagePreview.value = ''
  }
  newProductImageFile.value = file
  if (file) {
    newProductImagePreview.value = URL.createObjectURL(file)
    newProductImage.value = `/items/${file.name}`
  }
}

function resetImagePicker() {
  newProductImageFile.value = null
  if (newProductImagePreview.value) {
    URL.revokeObjectURL(newProductImagePreview.value)
    newProductImagePreview.value = ''
  }
  if (fileInputRef.value) {
    fileInputRef.value.value = ''
  }
}

async function handleAddProduct() {
  if (isAddingProduct.value) return
  isAddingProduct.value = true
  try {
    const ok = await game.addProductToCatalog({
      name: newProductName.value,
      basePrice: newProductPrice.value,
      initialQty: newProductQty.value,
      imageUrl: newProductImage.value,
      imageFile: newProductImageFile.value,
      slotId: selectedSlotId.value
    })
    if (ok) {
      newProductName.value = ''
      newProductPrice.value = 25
      newProductQty.value = 0
      newProductImage.value = '/items/default.webp'
      resetImagePicker()
    }
  } finally {
    isAddingProduct.value = false
  }
}

async function handleDeleteProduct(productName) {
  if (deletingProductName.value || game.simProgress.active) return
  deletingProductName.value = productName
  try {
    await game.deleteProductFromCatalog(productName)
  } finally {
    deletingProductName.value = ''
  }
}

async function openSlotDetails(slotId) {
  selectedSlotId.value = slotId
  closeSlotMenus(slotId)
  await nextTick()
  slotDetailsRef.value?.scrollIntoView({
    behavior: 'smooth',
    block: 'start'
  })
}

function setSlotZoneRef(slotId, el) {
  if (el) {
    slotZoneRefs.set(slotId, el)
  } else {
    slotZoneRefs.delete(slotId)
  }
}

function clearHoverCloseTimer() {
  if (hoverCloseTimer !== null) {
    clearTimeout(hoverCloseTimer)
    hoverCloseTimer = null
  }
}

function handleZoneEnter(slotId, event) {
  if (event?.pointerType && event.pointerType !== 'mouse') return
  clearHoverCloseTimer()
  if (dismissedHoverSlotId.value !== slotId) {
    hoveredSlotId.value = slotId
  }
}

function handleZoneLeave(slotId, event) {
  if (event?.pointerType && event.pointerType !== 'mouse') return
  const zoneEl = slotZoneRefs.get(slotId)
  const nextTarget = event?.relatedTarget

  if (zoneEl && nextTarget instanceof Node && zoneEl.contains(nextTarget)) {
    return
  }

  if (dismissedHoverSlotId.value === slotId) {
    dismissedHoverSlotId.value = null
  }

  clearHoverCloseTimer()
  hoverCloseTimer = window.setTimeout(() => {
    const currentZone = slotZoneRefs.get(slotId)
    if (currentZone?.matches?.(':hover') && dismissedHoverSlotId.value !== slotId) {
      hoveredSlotId.value = slotId
      return
    }
    if (hoveredSlotId.value === slotId) {
      hoveredSlotId.value = null
    }
  }, 120)
}

function isSlotMenuOpen(slotId) {
  return activeSlotId.value === slotId || hoveredSlotId.value === slotId
}

function closeSlotPanel(slotId) {
  clearHoverCloseTimer()
  if (activeSlotId.value === slotId) activeSlotId.value = null
  if (hoveredSlotId.value === slotId) hoveredSlotId.value = null
  dismissedHoverSlotId.value = slotId
}

function closeSlotMenus(slotId = null) {
  clearHoverCloseTimer()
  if (slotId !== null) {
    if (hoveredSlotId.value === slotId) hoveredSlotId.value = null
    if (activeSlotId.value === slotId) activeSlotId.value = null
    return
  }
  hoveredSlotId.value = null
  activeSlotId.value = null
  dismissedHoverSlotId.value = null
}

function clearWarehouseHoverTimer() {
  if (warehouseHoverTimer !== null) {
    clearTimeout(warehouseHoverTimer)
    warehouseHoverTimer = null
  }
}

function handleWarehouseEnter(event) {
  if (event?.pointerType && event.pointerType !== 'mouse') return
  clearWarehouseHoverTimer()
  if (!dismissedWarehouseHover.value) {
    warehouseHovered.value = true
  }
}

function handleWarehouseLeave(event) {
  if (event?.pointerType && event.pointerType !== 'mouse') return
  const nextTarget = event?.relatedTarget
  if (warehouseZoneRef.value && nextTarget instanceof Node && warehouseZoneRef.value.contains(nextTarget)) {
    return
  }

  if (dismissedWarehouseHover.value) {
    dismissedWarehouseHover.value = false
  }

  clearWarehouseHoverTimer()
  warehouseHoverTimer = window.setTimeout(() => {
    if (warehouseZoneRef.value?.matches?.(':hover') && !dismissedWarehouseHover.value) {
      warehouseHovered.value = true
      return
    }
    if (warehouseHovered.value) {
      warehouseHovered.value = false
    }
  }, 120)
}

function closeWarehousePanel() {
  clearWarehouseHoverTimer()
  warehouseActive.value = false
  warehouseHovered.value = false
  dismissedWarehouseHover.value = true
}

function toggleWarehouseMenu() {
  if (warehouseActive.value) {
    closeWarehousePanel()
    return
  }
  dismissedWarehouseHover.value = false
  warehouseActive.value = true
}

function isWarehouseMenuOpen() {
  return warehouseActive.value || warehouseHovered.value
}

onBeforeUnmount(() => {
  clearHoverCloseTimer()
  clearWarehouseHoverTimer()
  slotZoneRefs.clear()
  if (newProductImagePreview.value) {
    URL.revokeObjectURL(newProductImagePreview.value)
  }
})

watch(
    activeSlots,
    (list) => {
      if (!list.length) {
        selectedSlotId.value = null
      } else if (!list.some((s) => s.id === selectedSlotId.value)) {
        selectedSlotId.value = list[0].id
      }
    },
    {immediate: true}
)

watch(selectedSlotId, () => {
  itemSearch.value = ''
  itemStockFilter.value = 'all'
  opSearch.value = ''
  opTypeFilter.value = 'all'
  selectedDay.value = 'all'
})

function toggleSlotMenu(slotId) {
  if (activeSlotId.value === slotId) {
    closeSlotPanel(slotId)
    return
  }
  dismissedHoverSlotId.value = null
  activeSlotId.value = slotId
}

const OP_TYPE_LABELS = {
  sale: 'Продажа',
  purchase: 'Закупка',
  salary: 'Зарплата',
  build: 'Открытие',
  upgrade: 'Улучшение',
  staff_hire: 'Найм',
  price_change: 'Цена',
  withdraw: 'Вывод себе',
  adaptation_reset: 'Сброс адапт.',
  delivery_failed: 'Ошибка'
}

const availableDays = computed(() => {
  const days = new Set()
  if (game.currentDay) days.add(Number(game.currentDay))
  for (const op of selectedSlot.value?.history || []) {
    if (op.gameDay) days.add(Number(op.gameDay))
  }
  return [...days].sort((a, b) => b - a)
})

const filteredInventory = computed(() => {
  if (!selectedSlot.value) return []
  const query = itemSearch.value.trim().toLowerCase()

  return Object.values(selectedSlot.value.inventory || {}).filter((item) => {
    const matchesSearch = !query || item.name.toLowerCase().includes(query)
    if (!matchesSearch) return false

    if (itemStockFilter.value === 'in_stock') return item.qty > 0
    if (itemStockFilter.value === 'low') return item.qty > 0 && item.qty <= 3
    if (itemStockFilter.value === 'out') return item.qty === 0
    return true
  })
})

const filteredInventorySummary = computed(() => {
  return filteredInventory.value.reduce(
      (acc, item) => {
        acc.qty += item.qty || 0
        acc.value += (item.qty || 0) * (item.price || 0)
        return acc
      },
      {qty: 0, value: 0}
  )
})

const filteredHistory = computed(() => {
  if (!selectedSlot.value) return []
  const query = opSearch.value.trim().toLowerCase()

  return (selectedSlot.value.history || []).filter((op) => {
    if (selectedDay.value !== 'all' && Number(op.gameDay) !== Number(selectedDay.value)) {
      return false
    }

    const matchesSearch =
        !query ||
        (op.summary || '').toLowerCase().includes(query) ||
        (op.itemName || '').toLowerCase().includes(query)
    if (!matchesSearch) return false

    if (opTypeFilter.value === 'all') return true
    if (opTypeFilter.value === 'build_upgrade') {
      return op.type === 'build' || op.type === 'upgrade' || op.type === 'staff_hire'
    }
    return op.type === opTypeFilter.value
  })
})

const filteredHistorySum = computed(() => {
  return filteredHistory.value.reduce((sum, op) => sum + (Number(op.deltaMoney) || 0), 0)
})

const reconciliation = computed(() =>
    game.getSlotReconciliation(selectedSlot.value, selectedDay.value)
)

const demandReport = computed(() =>
    game.getSlotDemandReport(selectedSlot.value)
)
</script>

<template>
  <div class="w-full flex flex-wrap items-center justify-center gap-3 text-sm my-5 px-3">
    <div
        class="flex flex-wrap items-center justify-center gap-3 px-4 py-2.5 rounded-2xl bg-slate-900/80 backdrop-blur-md border border-white/10 shadow-xl shadow-black/40 text-sm text-slate-100">
      <div class="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/5 border border-white/10">
        <span class="text-slate-300">Общая касса:</span>
        <strong class="text-emerald-300">{{ game.money }}</strong>
        <img class="w-5" src="/icons/dollar-bill-part-2-svgrepo-com.svg" alt="">
      </div>

      <div class="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/5 border border-white/10">
        <span class="text-slate-300">Выручка за все время:</span>
        <strong class="text-sky-300">{{ game.totalRevenue }}</strong>
        <img class="w-5" src="/icons/dollar-bill-part-2-svgrepo-com.svg" alt="">
      </div>

      <div class="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-400/25">
        <span class="text-amber-300">В кармане:</span>
        <strong class="text-amber-200">{{ game.playerWallet }}</strong>
        <img class="w-5" src="/icons/dollar-bill-part-2-svgrepo-com.svg" alt="">
      </div>

      <button
          type="button"
          :disabled="game.simProgress.active || game.money <= 0"
          @click="game.withdrawToPlayer(Math.floor(game.money * 0.5), selectedSlotId)"
          class="px-3 py-1.5 rounded-lg bg-gradient-to-r from-amber-500/25 to-orange-500/25 border border-amber-400/40 text-amber-200 text-xs font-medium hover:from-amber-500/35 hover:to-orange-500/35 active:scale-95 transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
      >
        Забрать 50% выручки себе
      </button>

      <div class="h-5 w-px bg-white/15 hidden sm:block"></div>

      <span class="px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-slate-300">
        День: <strong class="text-white">{{ game.currentDay }}</strong> · Время: <strong
          class="text-white">{{ game.currentTimeLabel }}</strong>
      </span>

      <div class="flex items-center gap-2 text-slate-300">
        <span>Ларьков: <strong class="text-white">{{ game.stallsCount }}</strong></span>
        <span class="text-white/20">|</span>
        <span>Магазинов: <strong class="text-white">{{ game.shopsCount }}</strong></span>
        <span class="text-white/20">|</span>
        <span>Кассиров: <strong class="text-white">{{ game.totalCashiers }}</strong></span>
        <span class="text-white/20">|</span>
        <span>Свободно: <strong class="text-white">{{ game.emptyCount }} / 3</strong></span>
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-1.5">
      <button
          type="button"
          @click="game.resetGame()"
          class="px-2.5 py-1 rounded border text-xs cursor-pointer"
      >
        Сброс
      </button>
    </div>
  </div>

  <!-- Внешний контейнер без overflow-x-auto, чтобы sticky-панель работала корректно -->
  <div class="w-full max-w-320 mx-auto my-6 px-2 sm:px-4">
    <div class="w-full overflow-x-auto no-scrollbar rounded-2xl">
      <div
          class="min-w-[780px] lg:min-w-0 w-full px-4 py-6 flex flex-col items-center justify-center gap-6 bg-cover bg-center bg-no-repeat rounded-2xl overflow-visible"
          style="background-image: url('/objects/location.webp');"
      >
        <!-- Модальное окно уведомлений -->
        <div
            v-if="game.lastMessage"
            class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <div class="w-full max-w-sm rounded-2xl border border-slate-700 bg-slate-900 p-5 text-center shadow-2xl">
            <p class="text-sm text-amber-300 mb-4">
              {{ game.lastMessage }}
            </p>
            <button
                type="button"
                @click="game.lastMessage = ''"
                class="px-5 py-1.5 rounded-lg text-sm font-medium bg-amber-500 text-slate-950 hover:bg-amber-400 cursor-pointer"
            >
              OK
            </button>
          </div>
        </div>

        <!-- Основное поле: ряды точек слева + склад на другом конце справа -->
        <div class="w-full flex flex-row items-center justify-between gap-4 lg:gap-6">
          <div class="flex-1 flex flex-col items-start gap-6">
            <div
                v-for="slot in game.slots"
                :key="slot.id"
                class="w-full flex flex-row items-end gap-3 lg:gap-4"
            >
              <!-- Единая зона наведения: слот + мостик + выдвижная панель -->
              <div
                  :ref="(el) => setSlotZoneRef(slot.id, el)"
                  @pointerenter="handleZoneEnter(slot.id, $event)"
                  @pointerleave="handleZoneLeave(slot.id, $event)"
                  class="group relative shrink-0 flex items-center select-none"
              >
                <!-- Сам слот -->
                <div
                    @click="toggleSlotMenu(slot.id)"
                    class="relative w-40 h-40 sm:w-48 sm:h-48 lg:w-54 lg:h-54 flex items-center justify-center cursor-pointer"
                >
                  <!-- Выручка, остаток и кассиры конкретной точки сверху -->
                  <div
                      v-if="slot.type !== 'empty'"
                      class="absolute top-0 left-1/2 -translate-x-1/2 z-10 w-max max-w-[13rem] sm:max-w-[16rem] px-2 py-0.5 rounded bg-slate-900/90 border border-white/10 text-emerald-300 text-[10px] sm:text-[11px] font-semibold leading-tight text-center pointer-events-none"
                  >
                    <span class="block truncate sm:whitespace-normal">
                      Выр: {{ slot.revenue ?? 0 }} · Тов: {{ slot.stock ?? 0 }} · Кас: {{
                        slot.cashiers ?? 0
                      }}/{{ game.getMaxCashiersForType(slot.type) }}
                    </span>
                  </div>


                  <img
                      v-if="slot.type === 'stall'"
                      src="/objects/stall.webp"
                      alt=""
                      class="max-w-full max-h-full object-contain transition duration-200 group-hover:scale-[1.03] group-hover:brightness-105"
                  />

                  <img
                      v-else-if="slot.type === 'shop'"
                      src="/objects/shop.webp"
                      alt=""
                      class="max-w-full max-h-full object-contain transition duration-200 group-hover:scale-[1.03] group-hover:brightness-105"
                  />

                  <div
                      v-else
                      class="w-full h-full border-2 border-dashed border-current rounded-xl flex items-center justify-center text-center px-3 text-sm transition group-hover:border-amber-300 group-hover:bg-amber-400/10"
                  >
                    Место свободно
                  </div>
                </div>

                <!-- Невидимый мостик между слотом и панелью -->
                <div
                    v-if="isSlotMenuOpen(slot.id)"
                    class="w-3 self-stretch shrink-0"
                />

                <!-- Выдвижная панель -->
                <Transition name="slot-drawer">
                  <div
                      v-if="isSlotMenuOpen(slot.id)"
                      @click.stop
                      class="slot-drawer-panel absolute top-6 left-full ml-3 z-30 w-56 p-2.5 rounded-2xl bg-slate-950/92 backdrop-blur-xl border border-white/15 shadow-2xl shadow-black/60 flex flex-col items-stretch gap-1.5 whitespace-nowrap"
                  >
                    <div
                        class="flex items-center justify-between px-1 pb-1 mb-0.5 border-b border-white/10 text-[11px] text-slate-400">
                      <span class="font-semibold text-slate-200">
                        {{ slot.type === 'shop' ? 'Магазин' : slot.type === 'stall' ? 'Ларёк' : 'Участок' }} №{{
                          slot.id
                        }}
                      </span>

                      <div class="flex items-center gap-1.5">
                        <span
                            class="inline-flex items-center gap-1"
                            :class="slot.selling ? 'text-sky-300' : 'text-slate-500'"
                        >
                          <span
                              class="w-1.5 h-1.5 rounded-full"
                              :class="slot.selling ? 'bg-sky-400 animate-pulse' : 'bg-slate-600'"
                          />
                          {{ slot.selling ? 'Активна' : 'Неактивна' }}
                        </span>

                        <button
                            v-if="activeSlotId === slot.id"
                            type="button"
                            @click.stop="closeSlotPanel(slot.id)"
                            aria-label="Закрыть панель"
                            class="w-5 h-5 rounded-md flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer leading-none"
                        >
                          ✕
                        </button>
                      </div>
                    </div>

                    <button
                        v-if="slot.type === 'empty'"
                        type="button"
                        :disabled="game.simProgress.active || game.money < game.stallCost"
                        @click="game.buildStall(slot.id); closeSlotMenus(slot.id)"
                        class="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 active:scale-[0.98] transition disabled:opacity-40 shadow cursor-pointer flex items-center justify-between"
                    >
                      <span>Открыть ларёк</span>
                      <span class="flex items-center gap-1">
                        <span>{{ game.stallCost }}</span>
                        <img class="w-5" src="/icons/dollar-bill-part-2-svgrepo-com.svg" alt="">
                      </span>
                    </button>

                    <template v-else>
                      <button
                          type="button"
                          :disabled="game.simProgress.active || (!slot.selling && (slot.cashiers ?? 0) <= 0)"
                          @click="game.toggleSelling(slot.id)"
                          class="w-full px-3 py-2 rounded-xl text-xs font-semibold transition active:scale-[0.98] disabled:opacity-40 shadow cursor-pointer flex items-center justify-between"
                          :class="slot.selling
                            ? 'bg-rose-500/90 text-white hover:bg-rose-400'
                            : 'bg-sky-500 text-slate-950 hover:bg-sky-400'"
                      >
                        <span>
                          {{
                            slot.selling ? 'Остановить продажу' : (slot.cashiers ?? 0) <= 0 ? 'Нужен кассир' : 'Начать продажу'
                          }}
                        </span>
                      </button>

                      <button
                          type="button"
                          :disabled="
                          game.simProgress.active ||
                          (slot.cashiers ?? 0) >= game.getMaxCashiersForType(slot.type)
                        "
                          @click="game.hireCashier(slot.id)"
                          class="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-indigo-500 text-white hover:bg-indigo-400 active:scale-[0.98] transition disabled:opacity-40 shadow cursor-pointer flex items-center justify-between gap-2"
                      >
                        <span>
                          Кассир {{ slot.cashiers ?? 0 }}/{{ game.getMaxCashiersForType(slot.type) }}
                        </span>
                        <span class="inline-flex gap-1 items-center justify-center">
                          <span class="text-[11px] text-indigo-100 leading-none">
                            {{ game.cashierDailySalary }}
                          </span>
                          <img class="w-4 h-4 shrink-0" src="/icons/dollar-bill-part-2-svgrepo-com.svg" alt="">
                          <span class="text-[11px] text-indigo-100 leading-none">/д</span>
                        </span>
                      </button>

                      <button
                          type="button"
                          :disabled="game.simProgress.active || game.money < game.batchCost"
                          @click="game.buyStock(slot.id)"
                          class="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 active:scale-[0.98] transition disabled:opacity-40 shadow cursor-pointer flex items-center justify-between gap-2"
                      >
                        <span>Закупка</span>
                        <span class="inline-flex items-center gap-1">
                          <span>{{ game.batchCost }}</span>
                          <img class="w-4 h-4" src="/icons/dollar-bill-part-2-svgrepo-com.svg" alt="">
                        </span>
                      </button>

                      <button
                          v-if="slot.type === 'stall'"
                          type="button"
                          :disabled="game.simProgress.active || game.money < game.upgradeToShopCost"
                          @click="game.upgradeToShop(slot.id); closeSlotMenus(slot.id)"
                          class="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-emerald-500 text-slate-950 hover:bg-emerald-400 active:scale-[0.98] transition disabled:opacity-40 shadow cursor-pointer flex items-center justify-between gap-2"
                      >
                        <span>Улучшить</span>
                        <span class="inline-flex items-center gap-1">
                          <span>{{ game.upgradeToShopCost }}</span>
                          <img class="w-4 h-4" src="/icons/dollar-bill-part-2-svgrepo-com.svg" alt="">
                        </span>
                      </button>

                      <button
                          type="button"
                          @click="openSlotDetails(slot.id)"
                          class="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-white/10 text-slate-100 border border-white/15 hover:bg-white/20 active:scale-[0.98] transition cursor-pointer flex items-center justify-between"
                      >
                        <span>Товары и история</span>
                        <span class="text-slate-300">→</span>
                      </button>
                    </template>
                  </div>
                </Transition>
              </div>

              <!-- Дорожка: покупатели и фура со склада справа -->
              <div
                  v-if="slot.type !== 'empty'"
                  class="relative flex-1 min-w-[220px] h-40 sm:h-44"
              >
                <!-- Покупатели -->
                <div
                    v-for="v in slot.visitors"
                    :key="v.uid"
                    :style="{
                      left: `calc(-100px + (100% - 5rem + 48px) * ${(100 - Math.min(100, v.progress)) / 100})`
                    }"
                    class="absolute rotate-90 bottom-2 w-20 flex flex-col items-center will-change-[left]"
                >
                  <span
                      v-if="v.boughtText"
                      class="mb-1 px-2 py-0.5 rounded bg-white text-slate-950 text-xs font-semibold shadow whitespace-nowrap"
                  >
                    {{ v.boughtText }}
                  </span>

                  <img
                      :src="v.avatar"
                      alt=""
                      class="w-16 h-16 object-contain"
                  />
                </div>

                <!-- Фура едет со склада (progress = 0, справа) к точке (progress = 100, слева) -->
                <div
                    v-for="t in slot.trucks"
                    :key="t.uid"
                    :style="{
                      left: `calc(-48px + (100% - 6rem + 48px) * ${(100 - Math.min(100, t.progress)) / 100})`
                    }"
                    class="absolute -bottom-1 w-45 flex flex-col items-center z-10 will-change-[left]"
                >
                  <img
                      src="/objects/truck.webp"
                      alt=""
                      class="relative object-contain"
                  />
                  <span
                      v-if="t.statusText"
                      class="absolute bottom-5 px-2 py-0.5 rounded bg-amber-300 text-slate-950 text-xs font-semibold shadow whitespace-nowrap"
                  >
                    {{ t.statusText }}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <!-- Склад на другом конце экрана (справа): работает так же, как панели слотов -->
          <div
              ref="warehouseZoneRef"
              @pointerenter="handleWarehouseEnter"
              @pointerleave="handleWarehouseLeave"
              class="group relative w-44 sm:w-64 lg:w-80 shrink-0 flex items-center justify-center select-none"
          >
            <div
                @click="toggleWarehouseMenu"
                class="w-full flex items-center justify-center cursor-pointer"
            >
              <img
                  src="/objects/warehouse.webp"
                  alt=""
                  class="max-w-full object-contain rotate-90 transition-transform duration-200 group-hover:scale-[1.03] group-hover:brightness-105 will-change-transform"
              />
            </div>

            <Transition name="warehouse-drawer">
              <div
                  v-if="isWarehouseMenuOpen()"
                  @click.stop
                  class="warehouse-drawer-panel absolute top-6 right-full mr-3 z-30 w-60 p-3 rounded-2xl bg-slate-950/92 backdrop-blur-xl border border-white/15 shadow-2xl shadow-black/60 flex flex-col gap-2 pointer-events-auto will-change-[transform,opacity]"
              >
                <div class="flex items-center justify-between pb-1.5 border-b border-white/10 text-xs">
                  <span class="font-semibold text-slate-100">Склад</span>
                  <div class="flex items-center gap-1.5">
                    <span class="text-[11px] text-amber-300">
                      Партия +{{ game.batchQty }}
                    </span>
                    <button
                        v-if="warehouseActive"
                        type="button"
                        @click.stop="closeWarehousePanel"
                        aria-label="Закрыть панель"
                        class="w-5 h-5 rounded-md flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer leading-none"
                    >
                      ✕
                    </button>
                  </div>
                </div>

                <div class="text-[11px] text-slate-400">
                  Доступно для закупки на точки:
                </div>

                <div class="max-h-56 overflow-y-auto no-scrollbar flex flex-col gap-1">
                  <div
                      v-for="item in warehouseCatalog"
                      :key="item.name"
                      class="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-white/5 border border-white/10 text-xs"
                  >
                    <div class="flex items-center gap-2 min-w-0">
                      <img
                          :src="(item.image || '/items/default.webp').toLowerCase()"
                          :alt="item.name"
                          class="w-6 h-6 object-contain shrink-0 rounded bg-white/5"
                      />
                      <span class="text-slate-200 font-medium truncate">{{ item.name }}</span>
                    </div>
                    <span class="text-emerald-300 font-semibold shrink-0">+{{ game.batchQty }} шт.</span>
                  </div>
                </div>

                <div v-if="activeSlots.length" class="mt-1 flex flex-col gap-1">
                  <button
                      v-for="slot in activeSlots"
                      :key="slot.id"
                      type="button"
                      :disabled="game.simProgress.active || game.money < game.batchCost"
                      @click="game.buyStock(slot.id)"
                      class="w-full px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 active:scale-[0.98] transition disabled:opacity-40 cursor-pointer flex items-center justify-between"
                  >
                    <span>Закупить на точку №{{ slot.id }}</span>
                    <span class="flex items-center gap-1">
                      <span>{{ game.batchCost }}</span>
                      <img class="w-5" src="/icons/dollar-bill-part-2-svgrepo-com.svg" alt="">
                    </span>
                  </button>
                </div>
              </div>
            </Transition>
          </div>
        </div>
      </div>
    </div>

    <!-- Закреплённая панель деталей слота -->
    <div
        v-if="selectedSlot"
        ref="slotDetailsRef"
        class="sticky top-3 z-30 scroll-mt-4 w-full max-w-320 mx-auto my-4 px-4 py-4 rounded-2xl border border-slate-700 bg-slate-900/95 backdrop-blur-xl text-slate-100 shadow-2xl shadow-black/50 max-h-[calc(100vh-1.5rem)] overflow-y-auto"
    >
      <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div class="flex flex-wrap items-center gap-2.5">
          <h3 class="text-sm font-semibold">
            {{ selectedSlot.type === 'shop' ? 'Магазин' : 'Ларёк' }} №{{ selectedSlot.id }}
            · День {{ game.currentDay }}, {{ game.currentTimeLabel }} (08:00–20:00)
          </h3>

          <select
              :value="selectedSlotId"
              :disabled="game.simProgress.active"
              @change="selectedSlotId = Number($event.target.value); closeSlotMenus()"
              aria-label="Выбор объекта"
              class="px-2 py-1 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-amber-400 disabled:opacity-40 cursor-pointer"
          >
            <option
                v-for="slot in game.slots.filter((s) => s.type !== 'empty')"
                :key="slot.id"
                :value="slot.id"
            >
              {{ slot.type === 'shop' ? 'Магазин' : 'Ларёк' }} №{{ slot.id }}
            </option>
          </select>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <label class="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer select-none">
            <input
                :checked="game.simAutoRestock"
                @change="game.setSimAutoRestock($event.target.checked)"
                type="checkbox"
                class="rounded border-slate-600 bg-slate-800"
            />
            Автозакупка
          </label>

          <button
              type="button"
              :disabled="game.simProgress.active || (selectedSlot.cashiers ?? 0) <= 0"
              @click="game.simulateDays(selectedSlot.id, 1)"
              class="px-2.5 py-1 rounded bg-amber-500/20 border border-amber-500/50 text-amber-200 text-xs hover:bg-amber-500/30 disabled:opacity-40 cursor-pointer"
          >
            +1 день
          </button>
          <button
              type="button"
              :disabled="game.simProgress.active || (selectedSlot.cashiers ?? 0) <= 0"
              @click="game.simulateDays(selectedSlot.id, 3)"
              class="px-2.5 py-1 rounded bg-amber-500/20 border border-amber-500/50 text-amber-200 text-xs hover:bg-amber-500/30 disabled:opacity-40 cursor-pointer"
          >
            +3 дня
          </button>
          <button
              type="button"
              :disabled="game.simProgress.active || (selectedSlot.cashiers ?? 0) <= 0"
              @click="game.simulateDays(selectedSlot.id, 7)"
              class="px-2.5 py-1 rounded bg-amber-500/20 border border-amber-500/50 text-amber-200 text-xs hover:bg-amber-500/30 disabled:opacity-40 cursor-pointer"
          >
            +7 дней
          </button>
        </div>
      </div>

      <!-- Прогресс генерации операций -->
      <div
          v-if="game.simProgress.active && game.simProgress.slotId === selectedSlot.id"
          class="mb-4 rounded-xl border border-amber-500/40 bg-slate-950/70 p-3 text-xs"
      >
        <div class="flex items-center justify-between gap-2 mb-1.5">
          <span class="text-amber-200 font-medium">
            Генерация операций: {{ game.simProgress.label }}
          </span>
          <span class="font-semibold text-amber-300">
            {{ game.simProgress.percent }}%
          </span>
        </div>
        <div class="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
          <div
              class="h-full bg-amber-400 transition-[width] duration-100"
              :style="{ width: `${game.simProgress.percent}%` }"
          />
        </div>
      </div>

      <!-- Адаптация спроса -->
      <div
          v-if="demandReport"
          class="mb-4 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs"
      >
        <div class="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <div>
            <span class="font-semibold text-slate-200">Адаптация спроса</span>
            <span class="ml-2 text-[11px] text-slate-400">
              Учтено продаж: <strong>{{ demandReport.totalSales }}</strong>
              · Сброс: Д{{ demandReport.resetAtDay }} {{ demandReport.resetAtTime }}
            </span>
          </div>

          <button
              type="button"
              :disabled="game.simProgress.active || demandReport.totalSales === 0"
              @click="game.resetDemandAdaptation(selectedSlot.id)"
              class="px-2.5 py-1 rounded border border-rose-500/40 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20 disabled:opacity-40 cursor-pointer"
          >
            Сбросить адаптацию
          </button>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-5 gap-2">
          <div
              v-for="row in demandReport.items"
              :key="row.name"
              class="rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1.5"
          >
            <div class="flex items-center justify-between gap-1">
              <span class="font-medium text-slate-200 truncate">{{ row.name }}</span>
              <span class="text-[11px] text-slate-400">×{{ row.sales }}</span>
            </div>
            <div class="flex items-center justify-between gap-1 mt-0.5 text-[11px]">
              <span class="text-slate-300">{{ row.share.toFixed(1) }}%</span>
              <span
                  class="font-semibold"
                  :class="row.deltaShare > 0.3 ? 'text-emerald-300' : row.deltaShare < -0.3 ? 'text-rose-300' : 'text-slate-400'"
              >
                {{ row.deltaShare >= 0 ? '+' : '' }}{{ row.deltaShare.toFixed(1) }} п.п.
              </span>
            </div>
          </div>
        </div>
      </div>

      <!-- Сверка итогов: расхождения показываем только при выборе конкретного дня -->
      <div
          v-if="reconciliation"
          class="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4"
      >
        <div class="rounded-xl border border-slate-700/80 bg-slate-950/60 p-3 text-xs">
          <div class="flex items-center justify-between gap-2 mb-1">
            <span class="text-slate-400">День {{ reconciliation.day }} · Итог торговли (без вывода)</span>
            <span
                class="px-2 py-0.5 rounded font-semibold"
                :class="reconciliation.operatingProfit >= 0 ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'"
            >
              {{ reconciliation.operatingProfit > 0 ? '+' : '' }}{{ reconciliation.operatingProfit }}
            </span>
          </div>
          <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-slate-200">
            <span>Выручка: <strong>+{{ reconciliation.revenueFromHistory }}</strong></span>
            <span>Закупки: <strong>{{ reconciliation.purchasesCost }}</strong></span>
            <span class="text-amber-300">Забрано себе: <strong>{{ reconciliation.withdrawnAmount }}</strong></span>
          </div>
        </div>

        <div class="rounded-xl border border-slate-700/80 bg-slate-950/60 p-3 text-xs">
          <div class="flex items-center justify-between gap-2 mb-1">
            <span class="text-slate-400">День {{ reconciliation.day }} · Движение товара</span>
            <span
                class="px-2 py-0.5 rounded font-semibold"
                :class="reconciliation.dayNetStock >= 0 ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'"
            >
              {{ reconciliation.dayNetStock > 0 ? '+' : '' }}{{ reconciliation.dayNetStock }} шт.
            </span>
          </div>
          <div class="flex items-center justify-between text-slate-200">
            <span>Приход: <strong>+{{ reconciliation.dayBoughtQty }} шт.</strong></span>
            <span>Продано: <strong>-{{ reconciliation.daySoldQty }} шт.</strong></span>
          </div>
        </div>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <!-- Таблица товаров -->
        <div class="rounded-xl border border-slate-800 bg-slate-950/50 p-3 flex flex-col gap-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-xs font-semibold text-slate-300">
              Товары ({{ filteredInventory.length }})
            </span>
            <span class="text-[11px] text-slate-400">
              Итого: <strong>{{
                filteredInventorySummary.qty
              }} шт.</strong> на <strong>{{ filteredInventorySummary.value }}</strong>
            </span>
          </div>

          <form
              @submit.prevent="handleAddProduct"
              class="grid grid-cols-1 sm:grid-cols-5 gap-2 p-2.5 rounded-xl bg-slate-900/90 border border-slate-700/80 items-end"
          >
            <label class="sm:col-span-2 flex flex-col gap-1 text-[11px] text-slate-400">
              <span>Название товара</span>
              <input
                  v-model="newProductName"
                  type="text"
                  required
                  placeholder="Новый товар..."
                  class="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
              />
            </label>

            <label class="flex flex-col gap-1 text-[11px] text-slate-400">
              <span>Цена</span>
              <input
                  v-model.number="newProductPrice"
                  type="number"
                  min="1"
                  required
                  placeholder="Цена"
                  class="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-amber-400"
              />
            </label>

            <label class="flex flex-col gap-1 text-[11px] text-slate-400">
              <span>Старт шт.</span>
              <input
                  v-model.number="newProductQty"
                  type="number"
                  min="0"
                  placeholder="Старт шт."
                  class="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-amber-400"
              />
            </label>

            <button
                type="submit"
                :disabled="game.simProgress.active || isAddingProduct"
                class="px-3 py-1.5 rounded-lg bg-emerald-500 text-slate-950 text-xs font-semibold hover:bg-emerald-400 disabled:opacity-40 cursor-pointer"
            >
              + Добавить
            </button>

            <label class="sm:col-span-5 flex flex-col gap-1 text-[11px] text-slate-400">
              <span>Фото товара (сохранится в /items)</span>
              <div class="flex items-center gap-2">
                <input
                    ref="fileInputRef"
                    type="file"
                    accept=".webp,.png,.jpg,.jpeg,image/webp,image/png,image/jpeg"
                    @change="handleImageFileChange"
                    class="flex-1 px-2 py-1 rounded-lg bg-slate-950/70 border border-slate-800 text-[11px] text-slate-300 file:mr-2 file:px-2 file:py-0.5 file:rounded file:border-0 file:bg-slate-800 file:text-slate-100 cursor-pointer"
                />
                <img
                    v-if="newProductImagePreview"
                    :src="newProductImagePreview"
                    alt=""
                    class="w-8 h-8 object-contain rounded bg-slate-950 border border-slate-700 shrink-0"
                />
              </div>
            </label>
          </form>

          <div class="flex flex-wrap gap-2">
            <input
                v-model="itemSearch"
                type="text"
                placeholder="Поиск товара..."
                class="flex-1 min-w-[140px] px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
            />
            <select
                v-model="itemStockFilter"
                class="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-amber-400"
            >
              <option value="all">Все остатки</option>
              <option value="in_stock">В наличии</option>
              <option value="low">Мало (1–3)</option>
              <option value="out">Нет в наличии</option>
            </select>
          </div>

          <div class="overflow-x-auto no-scrollbar max-h-72 overflow-y-auto">
            <table class="w-full text-xs text-left border-collapse">
              <thead class="sticky top-0 bg-slate-950">
              <tr class="border-b border-slate-700 text-slate-400">
                <th class="py-1.5 pr-2">Товар</th>
                <th class="py-1.5 px-2">Кол-во</th>
                <th class="py-1.5 px-2">Цена</th>
                <th class="py-1.5 px-2 text-right">Сумма</th>
                <th class="py-1.5 pl-2 text-right w-8"></th>
              </tr>
              </thead>
              <tbody>
              <tr
                  v-for="item in filteredInventory"
                  :key="item.name"
                  class="border-b border-slate-800/80"
              >
                <td class="py-1.5 pr-2">
                  <div class="flex items-center gap-2">
                    <img
                        :src="(item.imageUrl || item.image_url || '/items/default.webp').toLowerCase()"
                        :alt="item.name"
                        class="w-6 h-6 object-contain shrink-0 rounded bg-white/5"
                    />
                    <span>{{ item.name }}</span>
                  </div>
                </td>
                <td
                    class="py-1.5 px-2 font-semibold"
                    :class="item.qty === 0 ? 'text-rose-400' : item.qty <= 3 ? 'text-amber-300' : 'text-emerald-300'"
                >
                  {{ item.qty }}
                </td>
                <td class="py-1.5 px-2 whitespace-nowrap">
                  <div class="inline-flex items-center gap-1">
                    <button
                        type="button"
                        :disabled="item.price <= 1"
                        @click="game.stepItemPrice(selectedSlot.id, item.name, -1)"
                        class="w-6 h-6 rounded bg-slate-800 border border-slate-600 text-slate-100 hover:bg-slate-700 disabled:opacity-40 cursor-pointer leading-none"
                    >
                      -
                    </button>
                    <span class="min-w-8 text-center font-semibold text-amber-300">
                      {{ item.price }}
                    </span>
                    <button
                        type="button"
                        @click="game.stepItemPrice(selectedSlot.id, item.name, 1)"
                        class="w-6 h-6 rounded bg-slate-800 border border-slate-600 text-slate-100 hover:bg-slate-700 cursor-pointer leading-none"
                    >
                      +
                    </button>
                  </div>
                </td>
                <td class="py-1.5 px-2 text-right text-slate-300">
                  {{ item.qty * item.price }}
                </td>
                <td class="py-1.5 pl-2 text-right">
                  <button
                      type="button"
                      :disabled="game.simProgress.active || deletingProductName === item.name"
                      @click="handleDeleteProduct(item.name)"
                      title="Удалить товар"
                      aria-label="Удалить товар"
                      class="w-6 h-6 rounded bg-rose-500/15 border border-rose-500/40 text-rose-300 hover:bg-rose-500/30 disabled:opacity-40 cursor-pointer leading-none"
                  >
                    ✕
                  </button>
                </td>
              </tr>
              <tr v-if="!filteredInventory.length">
                <td colspan="5" class="py-4 text-center text-slate-500">
                  Товары не найдены
                </td>
              </tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- Таблица операций -->
        <div class="rounded-xl border border-slate-800 bg-slate-950/50 p-3 flex flex-col gap-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-xs font-semibold text-slate-300">
              Операции ({{ filteredHistory.length }})
            </span>
            <span class="text-[11px] text-slate-400">
              Баланс по выборке:
              <strong :class="filteredHistorySum >= 0 ? 'text-emerald-300' : 'text-rose-300'">
                {{ filteredHistorySum > 0 ? '+' : '' }}{{ filteredHistorySum }}
              </strong>
            </span>
          </div>

          <div class="flex flex-wrap gap-2">
            <input
                v-model="opSearch"
                type="text"
                placeholder="Поиск по описанию..."
                class="flex-1 min-w-[140px] px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
            />
            <select
                v-model="selectedDay"
                class="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-amber-400"
            >
              <option value="all">Все дни</option>
              <option v-for="d in availableDays" :key="d" :value="d">
                День {{ d }}
              </option>
            </select>
            <select
                v-model="opTypeFilter"
                class="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-amber-400"
            >
              <option value="all">Все типы</option>
              <option value="sale">Продажи</option>
              <option value="purchase">Закупки</option>
              <option value="salary">Зарплата</option>
              <option value="build_upgrade">Открытие / Улучшение / Найм</option>
              <option value="price_change">Смена цены</option>
              <option value="withdraw">Вывод себе</option>
              <option value="adaptation_reset">Сброс адаптации</option>
              <option value="delivery_failed">Ошибки</option>
            </select>
          </div>

          <div class="overflow-x-auto no-scrollbar max-h-72 overflow-y-auto">
            <table class="w-full text-xs text-left border-collapse">
              <thead class="sticky top-0 bg-slate-950">
              <tr class="border-b border-slate-700 text-slate-400">
                <th class="py-1.5 pr-2">Тип</th>
                <th class="py-1.5 px-2">Описание</th>
                <th class="py-1.5 px-2 text-right">Деньги</th>
                <th class="py-1.5 pl-2 text-right">Время</th>
              </tr>
              </thead>
              <tbody>
              <tr
                  v-for="op in filteredHistory"
                  :key="op.id"
                  class="border-b border-slate-800/80 align-top"
              >
                <td class="py-1.5 pr-2 whitespace-nowrap text-slate-400">
                  {{ OP_TYPE_LABELS[op.type] || op.type }}
                </td>
                <td class="py-1.5 px-2">{{ op.summary }}</td>
                <td
                    class="py-1.5 px-2 text-right whitespace-nowrap font-semibold"
                    :class="(op.deltaMoney || 0) > 0 ? 'text-emerald-300' : (op.deltaMoney || 0) < 0 ? 'text-rose-300' : 'text-slate-500'"
                >
                  {{ (op.deltaMoney || 0) > 0 ? '+' : '' }}{{ op.deltaMoney || 0 }}
                </td>
                <td class="py-1.5 pr-3 text-right whitespace-nowrap text-slate-500">
                  {{ game.formatOperationTime(op) }}
                </td>
              </tr>
              <tr v-if="!filteredHistory.length">
                <td colspan="4" class="py-4 text-center text-slate-500">
                  Операции не найдены
                </td>
              </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.slot-drawer-panel::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: -14px;
  width: 14px;
}

.warehouse-drawer-panel::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  right: -14px;
  left: auto;
  width: 14px;
}

.slot-drawer-enter-active,
.slot-drawer-leave-active {
  transition: opacity 0.2s cubic-bezier(0.16, 1, 0.3, 1),
  transform 0.22s cubic-bezier(0.16, 1, 0.3, 1);
}

.slot-drawer-enter-from,
.slot-drawer-leave-to {
  opacity: 0;
  transform: translateX(-14px) scale(0.97);
}

.warehouse-drawer-enter-active,
.warehouse-drawer-leave-active {
  transition: opacity 0.2s cubic-bezier(0.16, 1, 0.3, 1),
  transform 0.22s cubic-bezier(0.16, 1, 0.3, 1);
}

.warehouse-drawer-enter-from,
.warehouse-drawer-leave-to {
  opacity: 0;
  transform: translateX(14px) scale(0.97);
}

.no-scrollbar {
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.no-scrollbar::-webkit-scrollbar {
  display: none;
}
</style>

