import {defineStore} from 'pinia'
import {computed, onBeforeUnmount, ref, watch} from 'vue'

const STORAGE_KEY = 'store_tycoon_slots_v6'
const API_BASE = '/api'
const SYNC_INTERVAL_MS = 15_000
const LOAD_TIMEOUT_MS = 3500
const HISTORY_LIMIT = 1000
const STALL_COST = 500
const UPGRADE_TO_SHOP_COST = 1500
const CASHIER_COST = 0
const CASHIER_DAILY_SALARY = 100 // зарплата одному кассиру за 1 рабочий день
const BATCH_QTY = 5 // +5 шт. каждого товара
const BATCH_COST = 120
const LINGER_DURATION_SEC = 1.8
const INITIAL_MONEY = 800
// Игровое время: 12-часовой рабочий день (08:00–20:00) = 3 минуты реального времени
const WORK_START_HOUR = 8
const WORK_HOURS = 12
const WORK_END_HOUR = WORK_START_HOUR + WORK_HOURS // 20:00
const WORK_DAY_REAL_SECONDS = 180 // 3 минуты
const MINUTES_PER_WORK_DAY = WORK_HOURS * 60 // 720 игровых минут
const GAME_MINUTES_PER_REAL_SEC = MINUTES_PER_WORK_DAY / WORK_DAY_REAL_SECONDS // 4 игровые минуты в секунду

const DEFAULT_IMAGE = '/items/default.webp'
const PEOPLE_IMAGES = [
    '/buyers/buyer_1.webp',
    '/buyers/buyer_2.webp',
    '/buyers/buyer_3.webp',
    '/buyers/buyer_4.webp',
    '/buyers/buyer_5.webp'
]

const ITEMS_CATALOG = [
    {name: 'Вода', price: 20, image_url: '/items/water.webp'},
    {name: 'Кофе', price: 35, image_url: '/items/coffee.webp'},
    {name: 'Снек', price: 25, image_url: '/items/snack.webp'},
    {name: 'Шоколад', price: 30, image_url: '/items/chocolate.webp'},
    {name: 'Хлеб', price: 10, image_url: '/items/bread.webp'},
    {name: 'Чай', price: 20, image_url: '/items/tea.webp'},
    {name: 'Консервы', price: 25, image_url: '/items/canned.webp'},
    {name: 'Сыр', price: 35, image_url: '/items/cheese.webp'},
    {name: 'Рис', price: 30, image_url: '/items/rice.webp'},
    {name: 'Яйца', price: 20, image_url: '/items/eggs.webp'}
]

let visitorSeq = 1
let truckSeq = 1
let historySeq = 1

function nextOperationId(prefix = 'op') {
    return `${prefix}_${Date.now()}_${historySeq++}`
}

function getMaxCashiersForType(type) {
    if (type === 'shop') return 2
    if (type === 'stall') return 1
    return 0
}

function getSlotMaxVisitors(slot) {
    if (!slot || slot.type === 'empty') return 0
    const maxAllowed = getMaxCashiersForType(slot.type)
    const cashiers = Math.min(maxAllowed, Math.max(0, Number(slot.cashiers) || 0))
    return Math.max(1, cashiers)
}

function formatMinutesToClock(minutesFromStart) {
    const clamped = Math.max(0, Math.min(MINUTES_PER_WORK_DAY, Math.floor(minutesFromStart)))
    const totalMinutes = WORK_START_HOUR * 60 + clamped
    const hh = String(Math.floor(totalMinutes / 60)).padStart(2, '0')
    const mm = String(totalMinutes % 60).padStart(2, '0')
    return `${hh}:${mm}`
}

function getCatalogEntries(catalogRows = []) {
    if (!Array.isArray(catalogRows) || catalogRows.length === 0) {
        return ITEMS_CATALOG
    }
    const fallbackByName = new Map(ITEMS_CATALOG.map((item) => [item.name, item]))
    return catalogRows.map((row) => {
        const fallback = fallbackByName.get(row.name)
        return {
            name: row.name,
            price: Math.max(1, Number(row.base_price ?? row.price ?? fallback?.price ?? 1) || 1),
            image_url: row.image_url || row.imageUrl || fallback?.image_url || DEFAULT_IMAGE
        }
    })
}

function createInventory(qtyPerItem = 0, catalogRows = []) {
    const entries = getCatalogEntries(catalogRows)
    const safeQty = Math.max(0, Number(qtyPerItem) || 0)
    const inventory = {}

    for (const item of entries) {
        inventory[item.name] = {
            name: item.name,
            qty: safeQty,
            price: item.price,
            imageUrl: item.image_url || DEFAULT_IMAGE
        }
    }
    return inventory
}

function sumInventoryQty(inventory) {
    return Object.values(inventory || {}).reduce((sum, entry) => sum + (entry.qty || 0), 0)
}

function normalizeInventory(rawInventory, fallbackQtyPerItem = 0, catalogRows = []) {
    const entries = getCatalogEntries(catalogRows)
    const base = createInventory(0, entries)

    if (!rawInventory || typeof rawInventory !== 'object') {
        return createInventory(fallbackQtyPerItem, entries)
    }

    for (const item of entries) {
        const saved = rawInventory[item.name]
        if (saved) {
            base[item.name] = {
                name: item.name,
                qty: Math.max(0, Number(saved.qty) || 0),
                price: Math.max(1, Number(saved.price) || item.price),
                imageUrl: saved.imageUrl || saved.image_url || item.image_url || DEFAULT_IMAGE
            }
        }
    }

    for (const [name, saved] of Object.entries(rawInventory)) {
        if (!base[name] && saved) {
            base[name] = {
                name,
                qty: Math.max(0, Number(saved.qty) || 0),
                price: Math.max(1, Number(saved.price) || 1),
                imageUrl: saved.imageUrl || saved.image_url || DEFAULT_IMAGE
            }
        }
    }

    return base
}

function createDemandAdaptation(history = [], catalogRows = []) {
    const entries = getCatalogEntries(catalogRows)
    const salesByItem = Object.fromEntries(entries.map((item) => [item.name, 0]))

    for (const op of history || []) {
        if (op.type === 'sale' && op.itemName && Object.hasOwn(salesByItem, op.itemName)) {
            salesByItem[op.itemName] += Number(op.qty) || 1
        }
    }

    return {
        salesByItem,
        resetAtDay: 1,
        resetAtTime: formatMinutesToClock(0)
    }
}

function normalizeDemandAdaptation(raw, history = [], catalogRows = []) {
    const base = createDemandAdaptation(history, catalogRows)
    if (!raw || typeof raw !== 'object') return base

    const salesByItem = {}
    for (const name of Object.keys(base.salesByItem)) {
        salesByItem[name] = Math.max(0, Number(raw.salesByItem?.[name]) || 0)
    }

    return {
        salesByItem,
        resetAtDay: Number(raw.resetAtDay) || 1,
        resetAtTime: raw.resetAtTime || formatMinutesToClock(0)
    }
}


function createDefaultSlots(catalogRows = []) {
    const entries = getCatalogEntries(catalogRows)
    return [1, 2, 3].map((id) => ({
        id,
        type: 'empty',
        cashiers: 0,
        stock: 0,
        revenue: 0,
        selling: false,
        inventory: createInventory(0, entries),
        demandAdaptation: createDemandAdaptation([], entries),
        history: [],
        visitors: [],
        trucks: []
    }))
}


function normalizeSlots(rawSlots, catalogRows = []) {
    const entries = getCatalogEntries(catalogRows)
    const defaults = createDefaultSlots(entries)
    if (!Array.isArray(rawSlots)) return defaults

    return defaults.map((def) => {
        const raw = rawSlots.find((s) => s.id === def.id)
        if (!raw) return def

        const type = raw.type || 'empty'
        const maxCashiers = getMaxCashiersForType(type)
        const cashiers = type === 'empty'
            ? 0
            : Math.min(maxCashiers, Math.max(0, Number(raw.cashiers ?? 0) || 0))

        const fallbackPerItem = type === 'empty'
            ? 0
            : Math.floor((Number(raw.stock) || 0) / Math.max(1, entries.length))
        const inventory = normalizeInventory(raw.inventory, fallbackPerItem, entries)
        const history = Array.isArray(raw.history) ? raw.history.slice(0, HISTORY_LIMIT) : []
        const demandAdaptation = normalizeDemandAdaptation(raw.demandAdaptation, history, entries)

        return {
            id: def.id,
            type,
            cashiers,
            stock: type === 'empty' ? 0 : sumInventoryQty(inventory),
            revenue: Number(raw.revenue) || 0,
            selling: Boolean(raw.selling),
            inventory,
            demandAdaptation,
            history,
            visitors: [],
            trucks: []
        }
    })
}

function appendHistoryEntry(slot, op) {
    if (!Array.isArray(slot.history)) slot.history = []
    slot.history.unshift(op)
    if (slot.history.length > HISTORY_LIMIT) {
        slot.history.length = HISTORY_LIMIT
    }
}

function deliverBatchToInventory(slot, entriesCatalog) {
    for (const item of entriesCatalog) {
        if (!slot.inventory[item.name]) {
            slot.inventory[item.name] = {
                name: item.name,
                qty: 0,
                price: item.price,
                imageUrl: item.image_url || DEFAULT_IMAGE
            }
        }
        slot.inventory[item.name].qty += BATCH_QTY
    }
    return BATCH_QTY * entriesCatalog.length
}

function readSavedState() {
    if (typeof localStorage === 'undefined') return null
    try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
    } catch {
        return null
    }
}

async function uploadProductImage(file) {
    if (!file) return DEFAULT_IMAGE
    const formData = new FormData()
    formData.append('file', file)

    const res = await fetch(`${API_BASE}/products/image`, {
        method: 'POST',
        body: formData
    })
    if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.detail || `HTTP ${res.status}`)
    }
    const data = await res.json()
    return data.image_url || DEFAULT_IMAGE
}

export const useGameStore = defineStore('game', () => {
    const saved = readSavedState()

    const catalog = ref(Array.isArray(saved?.catalog) ? saved.catalog : [])
    const localUpdatedAt = ref(Number(saved?.updatedAt) || 0)
    const money = ref(saved?.money ?? INITIAL_MONEY)
    const playerWallet = ref(saved?.playerWallet ?? 0)
    const slots = ref(normalizeSlots(saved?.slots, catalog.value))
    const lastMessage = ref('')
    const simAutoRestock = ref(saved?.simAutoRestock ?? true)

    // Буфер новых операций по слотам для отправки раз в 15 сек
    const pendingOperationsBySlot = ref({1: [], 2: [], 3: []})
    const syncStatus = ref({
        saving: false,
        loading: false,
        source: saved ? 'localStorage' : 'default',
        lastSyncedAt: null,
        lastError: ''
    })
    let syncInFlight = false
    let syncTimerId = null
    let isDisposed = false

    // Прогресс генерации операций (симуляции дней)
    const simProgress = ref({
        active: false,
        slotId: null,
        daysTotal: 0,
        dayCurrent: 0,
        percent: 0,
        label: ''
    })

    // Игровые часы
    const currentDay = ref(saved?.currentDay ?? 1)
    const dayMinutes = ref(saved?.dayMinutes ?? 0) // 0..720 (08:00..20:00)

    const currentTimeLabel = computed(() => formatMinutesToClock(dayMinutes.value))
    const isWorkingHours = computed(() => dayMinutes.value < MINUTES_PER_WORK_DAY)
    const anySlotSelling = computed(() => slots.value.some((s) => s.type !== 'empty' && s.selling))

    const stallsCount = computed(() => slots.value.filter((s) => s.type === 'stall').length)
    const shopsCount = computed(() => slots.value.filter((s) => s.type === 'shop').length)
    const emptyCount = computed(() => slots.value.filter((s) => s.type === 'empty').length)
    const totalRevenue = computed(() => slots.value.reduce((sum, s) => sum + (s.revenue || 0), 0))
    const totalCashiers = computed(() =>
        slots.value.reduce((sum, s) => sum + (s.type === 'empty' ? 0 : (Number(s.cashiers) || 0)), 0)
    )
    const catalogEntries = computed(() => getCatalogEntries(catalog.value))
    const batchTotalQty = computed(() => BATCH_QTY * catalogEntries.value.length)

    function findActiveSlot(slotId) {
        return slots.value.find((s) => s.id === slotId && s.type !== 'empty') || null
    }

    function applyCatalogToSlots(rows) {
        const entries = getCatalogEntries(rows)
        slots.value = slots.value.map((slot) => {
            const inventory = normalizeInventory(slot.inventory, 0, entries)
            const demandAdaptation = normalizeDemandAdaptation(slot.demandAdaptation, slot.history, entries)
            return {
                ...slot,
                inventory,
                demandAdaptation,
                stock: slot.type === 'empty' ? 0 : sumInventoryQty(inventory)
            }
        })
    }

    function enqueuePendingOperation(slotId, entry) {
        if (!pendingOperationsBySlot.value[slotId]) {
            pendingOperationsBySlot.value[slotId] = []
        }
        pendingOperationsBySlot.value[slotId].push(entry)
    }

    function hasPendingOperations() {
        return Object.values(pendingOperationsBySlot.value || {}).some(
            (list) => Array.isArray(list) && list.length > 0
        )
    }

    function recordOperation(slot, entry) {
        const op = {
            id: nextOperationId('op'),
            timestamp: new Date().toISOString(),
            gameDay: currentDay.value,
            gameTime: currentTimeLabel.value,
            ...entry
        }
        appendHistoryEntry(slot, op)
        enqueuePendingOperation(slot.id, op)
    }

    function saveToLocalStorage() {
        if (typeof localStorage === 'undefined') return
        localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({
                updatedAt: localUpdatedAt.value,
                catalog: catalog.value,
                money: money.value,
                playerWallet: playerWallet.value,
                simAutoRestock: simAutoRestock.value,
                currentDay: currentDay.value,
                dayMinutes: dayMinutes.value,
                slots: slots.value.map(({
                                            id,
                                            type,
                                            cashiers,
                                            stock,
                                            revenue,
                                            selling,
                                            inventory,
                                            demandAdaptation,
                                            history
                                        }) => ({
                    id,
                    type,
                    cashiers,
                    stock,
                    revenue,
                    selling,
                    inventory,
                    demandAdaptation,
                    history: (history || []).slice(0, HISTORY_LIMIT),
                    visitors: [],
                    trucks: []
                }))
            })
        )
    }

    function touchLocalState() {
        localUpdatedAt.value = Date.now()
        saveToLocalStorage()
    }

    function buildSyncPayload() {
        return {
            updatedAt: localUpdatedAt.value,
            money: money.value,
            playerWallet: playerWallet.value,
            currentDay: currentDay.value,
            dayMinutes: Math.floor(dayMinutes.value),
            simAutoRestock: simAutoRestock.value,
            slots: slots.value.map((slot) => ({
                id: slot.id,
                type: slot.type,
                cashiers: slot.cashiers,
                stock: slot.stock,
                revenue: slot.revenue,
                selling: slot.selling,
                inventory: slot.inventory,
                demandAdaptation: slot.demandAdaptation,
                newOperations: pendingOperationsBySlot.value[slot.id] || []
            }))
        }
    }

    function flushSyncOnUnload() {
        if (simProgress.value.active) return
        saveToLocalStorage()

        if (typeof fetch !== 'function') return
        try {
            void fetch(`${API_BASE}/sync`, {
                method: 'PUT',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(buildSyncPayload()),
                keepalive: true
            })
        } catch {
            // игнорируем ошибки при выгрузке
        }
    }

    async function syncGameState({force = false} = {}) {
        if (isDisposed || syncInFlight) return false
        if (!force && simProgress.value.active) return false

        syncInFlight = true
        syncStatus.value.saving = true
        syncStatus.value.lastError = ''

        const snapshotCounts = Object.fromEntries(
            slots.value.map((s) => [s.id, (pendingOperationsBySlot.value[s.id] || []).length])
        )

        try {
            const response = await fetch(`${API_BASE}/sync`, {
                method: 'PUT',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(buildSyncPayload())
            })
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`)
            }

            for (const slot of slots.value) {
                const sentCount = snapshotCounts[slot.id] || 0
                if (sentCount > 0 && Array.isArray(pendingOperationsBySlot.value[slot.id])) {
                    pendingOperationsBySlot.value[slot.id].splice(0, sentCount)
                }
            }

            syncStatus.value.lastSyncedAt = new Date().toISOString()
            syncStatus.value.source = 'server'
            return true
        } catch (err) {
            syncStatus.value.lastError = err instanceof Error ? err.message : 'Sync failed'
            return false
        } finally {
            syncStatus.value.saving = false
            syncInFlight = false
        }
    }

    async function fetchCatalog() {
        if (isDisposed) return []
        try {
            const res = await fetch(`${API_BASE}/products`, {cache: 'no-store'})
            if (!res.ok) return catalog.value
            const rows = await res.json()
            if (Array.isArray(rows) && rows.length > 0) {
                catalog.value = rows
                applyCatalogToSlots(rows)
                saveToLocalStorage()
            }
        } catch {
            // оставляем текущий каталог
        }
        return catalog.value
    }

    async function loadGameStateFromServer({timeoutMs = LOAD_TIMEOUT_MS, preservePending = false} = {}) {
        if (isDisposed) return false

        syncStatus.value.loading = true
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
        const timeoutId = controller
            ? window.setTimeout(() => controller.abort(), timeoutMs)
            : null

        try {
            const response = await fetch(`${API_BASE}/state`, {
                signal: controller?.signal,
                cache: 'no-store'
            })
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`)
            }

            const data = await response.json()
            if (!data || typeof data !== 'object' || !Array.isArray(data.slots)) {
                throw new Error('Invalid server state payload')
            }

            if (Array.isArray(data.catalog) && data.catalog.length > 0) {
                catalog.value = data.catalog
            } else if (!catalog.value.length) {
                void fetchCatalog()
            }

            const serverUpdatedAt = Number(data.updatedAt ?? data.updated_at ?? 0) || 0
            const hasUnsyncedLocal = hasPendingOperations() || localUpdatedAt.value > serverUpdatedAt + 1000

            if (preservePending && hasUnsyncedLocal) {
                applyCatalogToSlots(catalog.value)
                return true
            }

            money.value = Number(data.money ?? money.value)
            playerWallet.value = Number(data.playerWallet ?? data.player_wallet ?? playerWallet.value)
            currentDay.value = Number(data.currentDay ?? data.current_day ?? currentDay.value)
            dayMinutes.value = Number(data.dayMinutes ?? data.day_minutes ?? dayMinutes.value)
            simAutoRestock.value = Boolean(data.simAutoRestock ?? data.sim_auto_restock ?? simAutoRestock.value)
            slots.value = normalizeSlots(data.slots, catalog.value)
            localUpdatedAt.value = Math.max(localUpdatedAt.value, serverUpdatedAt)

            if (!preservePending) {
                pendingOperationsBySlot.value = {1: [], 2: [], 3: []}
            }
            saveToLocalStorage()
            syncStatus.value.source = 'server'
            syncStatus.value.lastError = ''
            return true
        } catch (err) {
            syncStatus.value.source = saved ? 'localStorage' : 'default'
            syncStatus.value.lastError = err instanceof Error ? err.message : 'Load failed'
            return false
        } finally {
            if (timeoutId !== null) {
                clearTimeout(timeoutId)
            }
            syncStatus.value.loading = false
        }
    }

    async function syncOnReload() {
        if (isDisposed || simProgress.value.active) return false
        if (hasPendingOperations()) {
            const synced = await syncGameState({force: true})
            if (synced) {
                return loadGameStateFromServer({preservePending: false})
            }
        }
        return loadGameStateFromServer({preservePending: true})
    }

    async function addProductToCatalog({
                                           name,
                                           basePrice,
                                           imageUrl = DEFAULT_IMAGE,
                                           imageFile = null,
                                           initialQty = 0,
                                           slotId = null
                                       }) {
        if (simProgress.value.active) return false
        const cleanName = String(name || '').trim()
        if (!cleanName) {
            lastMessage.value = 'Введите название товара'
            return false
        }

        let resolvedImage = String(imageUrl || '').trim() || DEFAULT_IMAGE
        if (imageFile) {
            try {
                resolvedImage = await uploadProductImage(imageFile)
            } catch (err) {
                lastMessage.value = `Не удалось сохранить фото: ${err instanceof Error ? err.message : 'ошибка'}`
                return false
            }
        }

        const safePrice = Math.max(1, Math.round(Number(basePrice) || 1))
        const safeQty = Math.max(0, Math.floor(Number(initialQty) || 0))

        const exists = catalog.value.some((p) => p.name.toLowerCase() === cleanName.toLowerCase())
        if (exists) {
            lastMessage.value = `Товар «${cleanName}» уже есть в каталоге`
            return false
        }

        catalog.value = [
            ...catalog.value,
            {id: Date.now(), name: cleanName, base_price: safePrice, image_url: resolvedImage}
        ]

        slots.value = slots.value.map((slot) => {
            const slotQty = slot.type === 'empty' ? 0 : safeQty
            const inventory = {
                ...(slot.inventory || {}),
                [cleanName]: {
                    name: cleanName,
                    qty: slotQty,
                    price: safePrice,
                    imageUrl: resolvedImage
                }
            }
            const salesByItem = {
                ...(slot.demandAdaptation?.salesByItem || {}),
                [cleanName]: 0
            }
            return {
                ...slot,
                inventory,
                demandAdaptation: {
                    salesByItem,
                    resetAtDay: slot.demandAdaptation?.resetAtDay || currentDay.value,
                    resetAtTime: slot.demandAdaptation?.resetAtTime || currentTimeLabel.value
                },
                stock: slot.type === 'empty' ? 0 : sumInventoryQty(inventory)
            }
        })

        const targetSlot = slotId ? findActiveSlot(slotId) : slots.value.find((s) => s.type !== 'empty')
        if (targetSlot) {
            recordOperation(targetSlot, {
                type: 'price_change',
                itemName: cleanName,
                newPrice: safePrice,
                deltaQty: safeQty > 0 ? safeQty : undefined,
                deltaMoney: 0,
                summary: `Добавлен товар «${cleanName}» (цена ${safePrice}, старт +${safeQty})`
            })
        }

        touchLocalState()
        lastMessage.value = `Товар «${cleanName}» добавлен в каталог`

        try {
            const res = await fetch(`${API_BASE}/products`, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({
                    name: cleanName,
                    base_price: safePrice,
                    image_url: resolvedImage,
                    initial_qty: safeQty
                })
            })
            if (res.status === 409) {
                lastMessage.value = `Товар «${cleanName}» уже существует на сервере`
                return false
            }
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            const created = await res.json()
            catalog.value = catalog.value.map((p) => (p.name === cleanName ? created : p))
            saveToLocalStorage()
        } catch {
            // локально товар уже добавлен, при следующем syncGameState слоты синхронизируются
        }

        return true
    }

    async function deleteProductFromCatalog(productName) {
        if (simProgress.value.active) return false
        const cleanName = String(productName || '').trim()
        if (!cleanName) return false

        const productId = catalog.value.find((p) => p.name === cleanName)?.id
        catalog.value = catalog.value.filter((p) => p.name !== cleanName)

        slots.value = slots.value.map((slot) => {
            const nextInventory = {...(slot.inventory || {})}
            delete nextInventory[cleanName]

            const nextSales = {...(slot.demandAdaptation?.salesByItem || {})}
            delete nextSales[cleanName]

            return {
                ...slot,
                inventory: nextInventory,
                demandAdaptation: {
                    salesByItem: nextSales,
                    resetAtDay: slot.demandAdaptation?.resetAtDay || currentDay.value,
                    resetAtTime: slot.demandAdaptation?.resetAtTime || currentTimeLabel.value
                },
                stock: slot.type === 'empty' ? 0 : sumInventoryQty(nextInventory)
            }
        })

        const targetSlot = slots.value.find((s) => s.type !== 'empty')
        if (targetSlot) {
            recordOperation(targetSlot, {
                type: 'price_change',
                itemName: cleanName,
                deltaMoney: 0,
                summary: `Удалён товар «${cleanName}» из каталога`
            })
        }

        touchLocalState()
        lastMessage.value = `Товар «${cleanName}» удалён`

        if (productId) {
            try {
                const res = await fetch(`${API_BASE}/products/${productId}`, {method: 'DELETE'})
                if (!res.ok && res.status !== 404) {
                    throw new Error(`HTTP ${res.status}`)
                }
                await fetchCatalog()
            } catch {
                // локальное состояние уже обновлено
            }
        }

        return true
    }

    function setSimAutoRestock(value) {
        simAutoRestock.value = Boolean(value)
    }

    function formatOperationTime(op) {
        if (!op) return ''
        if (op.gameDay && op.gameTime) {
            return `Д${op.gameDay} · ${op.gameTime}`
        }
        const iso = typeof op === 'string' ? op : op.timestamp
        if (!iso) return ''
        return new Date(iso).toLocaleTimeString('ru-RU', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        })
    }

    function payCashierSalary(slot, gameDay = currentDay.value, gameTime = `${WORK_END_HOUR}:00`, targetGenerated = null) {
        if (!slot || slot.type === 'empty') return 0
        const count = Math.max(0, Number(slot.cashiers) || 0)
        if (count <= 0) return 0

        const totalSalary = count * CASHIER_DAILY_SALARY
        money.value -= totalSalary

        const op = {
            id: nextOperationId('op_sal'),
            timestamp: new Date().toISOString(),
            gameDay,
            gameTime,
            type: 'salary',
            deltaMoney: -totalSalary,
            summary: `[День ${gameDay}, ${gameTime}] Зарплата кассирам: ${count} × ${CASHIER_DAILY_SALARY} (-${totalSalary})`
        }

        if (Array.isArray(targetGenerated)) {
            targetGenerated.push(op)
        } else {
            appendHistoryEntry(slot, op)
            enqueuePendingOperation(slot.id, op)
        }

        return totalSalary
    }

    function addAdaptationSale(slot, itemName, qty = 1) {
        if (!slot.demandAdaptation) {
            slot.demandAdaptation = createDemandAdaptation(slot.history, catalog.value)
        }
        if (!Object.hasOwn(slot.demandAdaptation.salesByItem, itemName)) {
            slot.demandAdaptation.salesByItem[itemName] = 0
        }
        slot.demandAdaptation.salesByItem[itemName] += Math.max(1, Number(qty) || 1)
    }

    async function resetDemandAdaptation(slotId) {
        if (simProgress.value.active) return
        const slot = findActiveSlot(slotId)
        if (!slot) return

        const resetDay = currentDay.value
        const resetTime = currentTimeLabel.value

        slot.demandAdaptation = {
            salesByItem: Object.fromEntries(catalogEntries.value.map((i) => [i.name, 0])),
            resetAtDay: resetDay,
            resetAtTime: resetTime
        }

        const op = {
            id: nextOperationId('op'),
            timestamp: new Date().toISOString(),
            gameDay: resetDay,
            gameTime: resetTime,
            type: 'adaptation_reset',
            deltaMoney: 0,
            summary: 'Сброшена адаптация спроса (веса товаров выровнены)'
        }
        appendHistoryEntry(slot, op)
        lastMessage.value = `Точка №${slot.id}: адаптация спроса сброшена`

        try {
            const params = new URLSearchParams({
                game_day: String(resetDay),
                game_time: resetTime
            })
            const res = await fetch(`${API_BASE}/slots/${slotId}/adaptation/reset?${params}`, {
                method: 'POST'
            })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
        } catch {
            enqueuePendingOperation(slot.id, op)
        }
    }

    function getSlotDemandReport(slot) {
        if (!slot || slot.type === 'empty') return null

        const entriesCatalog = catalogEntries.value
        const adaptation = normalizeDemandAdaptation(slot.demandAdaptation, slot.history, entriesCatalog)
        const entries = entriesCatalog.map((cat) => {
            const invItem = slot.inventory?.[cat.name]
            const qty = Number(invItem?.qty) || 0
            const sales = Number(adaptation.salesByItem[cat.name]) || 0
            return {
                name: cat.name,
                qty,
                price: Number(invItem?.price) || cat.price,
                sales,
                weight: qty > 0 ? 1 + sales : 0
            }
        })

        const activeEntries = entries.filter((e) => e.qty > 0)
        const baseShare = activeEntries.length > 0 ? 100 / activeEntries.length : 0
        const totalWeight = entries.reduce((sum, e) => sum + e.weight, 0)
        const totalSales = entries.reduce((sum, e) => sum + e.sales, 0)

        const items = entries
            .map((e) => {
                const share = totalWeight > 0 ? (e.weight / totalWeight) * 100 : 0
                const deltaShare = e.qty > 0 ? share - baseShare : 0
                return {
                    ...e,
                    share,
                    baseShare: e.qty > 0 ? baseShare : 0,
                    deltaShare
                }
            })
            .sort((a, b) => b.deltaShare - a.deltaShare || b.sales - a.sales)

        return {
            totalSales,
            totalWeight,
            resetAtDay: adaptation.resetAtDay,
            resetAtTime: adaptation.resetAtTime,
            items
        }
    }

    async function withdrawToPlayer(amount, slotId = null) {
        if (simProgress.value.active) return
        const safeAmount = Math.floor(Number(amount) || 0)
        if (safeAmount <= 0) {
            lastMessage.value = 'Недостаточно средств'
            return
        }
        if (safeAmount > money.value) {
            lastMessage.value = `Недостаточно денег в кассе магазина (доступно ${money.value})`
            return
        }

        money.value -= safeAmount
        playerWallet.value += safeAmount

        const targetSlot = slotId ? findActiveSlot(slotId) : slots.value.find((s) => s.type !== 'empty')
        const op = {
            id: nextOperationId('op'),
            timestamp: new Date().toISOString(),
            gameDay: currentDay.value,
            gameTime: currentTimeLabel.value,
            type: 'withdraw',
            deltaMoney: -safeAmount,
            summary: `Вывод владельцу: ${safeAmount} (из кассы магазина в карман)`
        }

        if (targetSlot) {
            appendHistoryEntry(targetSlot, op)
        }

        lastMessage.value = `Забрано себе: ${safeAmount}. В кармане: ${playerWallet.value}, в магазине: ${money.value}`

        try {
            const res = await fetch(`${API_BASE}/withdraw`, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({
                    amount: safeAmount,
                    slot_id: targetSlot?.id ?? null,
                    game_day: currentDay.value,
                    game_time: currentTimeLabel.value
                })
            })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
        } catch {
            if (targetSlot) enqueuePendingOperation(targetSlot.id, op)
        }
    }

    function hireCashier(slotId) {
        if (simProgress.value.active) return
        const slot = findActiveSlot(slotId)
        if (!slot) return

        const maxCashiers = getMaxCashiersForType(slot.type)
        const currentCashiers = Number(slot.cashiers) || 0

        if (currentCashiers >= maxCashiers) {
            lastMessage.value = slot.type === 'stall'
                ? `В ларьке №${slot.id} доступен только 1 кассир. Улучшите до магазина для найма второго.`
                : `В магазине №${slot.id} уже нанято максимум кассиров (${maxCashiers}).`
            return
        }

        slot.cashiers = currentCashiers + 1

        recordOperation(slot, {
            type: 'staff_hire',
            deltaMoney: 0,
            summary: `Нанят кассир бесплатно (${slot.cashiers}/${maxCashiers}, зп ${CASHIER_DAILY_SALARY}/день)`
        })

        lastMessage.value = `Точка №${slot.id}: нанят кассир (${slot.cashiers}/${maxCashiers}). Зарплата: ${CASHIER_DAILY_SALARY}/день. Макс. покупателей за раз: ${getSlotMaxVisitors(slot)}`
    }

    function sumOpsMoney(history, type) {
        return history
            .filter((op) => op.type === type)
            .reduce((sum, op) => sum + (Number(op.deltaMoney) || 0), 0)
    }

    function getSlotReconciliation(slot, selectedDay = 'all') {
        if (!slot) return null

        const allHistory = slot.history || []
        const isDayScoped = selectedDay !== 'all' && selectedDay !== null && selectedDay !== undefined
        const dayNum = Number(selectedDay)
        const history = isDayScoped ? allHistory.filter((op) => Number(op.gameDay) === dayNum) : allHistory

        const revenueFromHistory = sumOpsMoney(history, 'sale')
        const purchasesCost = sumOpsMoney(history, 'purchase')
        const salaryCost = sumOpsMoney(history, 'salary')
        const capexCost = history
            .filter((op) => op.type === 'build' || op.type === 'upgrade' || op.type === 'staff_hire')
            .reduce((sum, op) => sum + (Number(op.deltaMoney) || 0), 0)
        const withdrawnAmount = history
            .filter((op) => op.type === 'withdraw')
            .reduce((sum, op) => sum + Math.abs(Number(op.deltaMoney) || 0), 0)

        const dayBoughtQty = history.reduce((sum, op) => {
            if (op.type === 'build') return sum + (Number(op.deltaQty) || 0)
            if (op.type === 'purchase') return sum + (Number(op.qty) || 0)
            return sum
        }, 0)
        const daySoldQty = history
            .filter((op) => op.type === 'sale')
            .reduce((sum, op) => sum + (Number(op.qty) || 0), 0)

        return {
            isDayScoped,
            day: isDayScoped ? dayNum : null,
            revenueFromHistory,
            purchasesCost,
            salaryCost,
            capexCost,
            withdrawnAmount,
            operatingProfit: revenueFromHistory + purchasesCost + salaryCost,
            dayBoughtQty,
            daySoldQty,
            dayNetStock: dayBoughtQty - daySoldQty,
            actualRevenue: Number(slot.revenue) || 0,
            actualStock: sumInventoryQty(slot.inventory),
            recordsCount: history.length,
            isLimitReached: !isDayScoped && allHistory.length >= HISTORY_LIMIT
        }
    }

    function pickPerson(slot) {
        const used = new Set(slot.visitors.map((v) => v.avatar))
        const free = PEOPLE_IMAGES.filter((img) => !used.has(img))
        const pool = free.length ? free : PEOPLE_IMAGES
        return pool[Math.floor(Math.random() * pool.length)]
    }

    function pickWantedItem(slot) {
        const available = Object.values(slot.inventory || {}).filter((i) => i.qty > 0)
        const entriesCatalog = catalogEntries.value
        if (!available.length) {
            const fallback = entriesCatalog[Math.floor(Math.random() * entriesCatalog.length)]
            return slot.inventory?.[fallback.name] || fallback
        }

        const salesByItem = slot.demandAdaptation?.salesByItem || {}
        const weighted = available.map((item) => ({
            item,
            weight: 1 + (Number(salesByItem[item.name]) || 0)
        }))
        const totalWeight = weighted.reduce((sum, w) => sum + w.weight, 0)

        let roll = Math.random() * totalWeight
        for (const w of weighted) {
            roll -= w.weight
            if (roll <= 0) return w.item
        }
        return available[available.length - 1]
    }

    function spawnVisitor(slot) {
        const maxVisitors = getSlotMaxVisitors(slot)
        if (slot.visitors.length >= maxVisitors) return

        const item = pickWantedItem(slot)
        const qty = slot.type === 'shop' && Math.random() > 0.5 ? 2 : 1

        slot.visitors.push({
            uid: visitorSeq++,
            avatar: pickPerson(slot),
            progress: 70,
            boughtText: '',
            done: false,
            wantedItemName: item.name,
            wantedQty: qty
        })
    }

    function buildStall(slotId) {
        if (simProgress.value.active) return
        const slot = slots.value.find((s) => s.id === slotId)
        if (!slot || slot.type !== 'empty') return
        if (money.value < STALL_COST) {
            lastMessage.value = `Не хватает денег (нужно ${STALL_COST})`
            return
        }

        const entriesCatalog = catalogEntries.value
        const initialQtyPerItem = 0

        money.value -= STALL_COST
        slot.type = 'stall'
        slot.cashiers = 0
        slot.inventory = createInventory(initialQtyPerItem, entriesCatalog)
        slot.stock = sumInventoryQty(slot.inventory)
        slot.revenue = 0
        slot.selling = false
        slot.history = []
        slot.demandAdaptation = createDemandAdaptation([], entriesCatalog)
        slot.visitors = []
        slot.trucks = []

        recordOperation(slot, {
            type: 'build',
            deltaQty: slot.stock,
            deltaMoney: -STALL_COST,
            summary: initialQtyPerItem > 0
                ? `Открыт ларёк (-${STALL_COST}, 0 кассиров, стартовый товар +${initialQtyPerItem} каждого)`
                : `Открыт ларёк (-${STALL_COST}, 0 кассиров)`
        })

        lastMessage.value = `Поставлен ларёк №${slot.id}. Наймите кассира для начала продаж`
    }

    function upgradeToShop(slotId) {
        if (simProgress.value.active) return
        const slot = slots.value.find((s) => s.id === slotId)
        if (!slot || slot.type !== 'stall') return
        if (money.value < UPGRADE_TO_SHOP_COST) {
            lastMessage.value = `Не хватает денег на улучшение (нужно ${UPGRADE_TO_SHOP_COST})`
            return
        }

        money.value -= UPGRADE_TO_SHOP_COST
        slot.type = 'shop'
        slot.cashiers = Math.min(getMaxCashiersForType('shop'), Math.max(0, Number(slot.cashiers) || 0))

        recordOperation(slot, {
            type: 'upgrade',
            deltaMoney: -UPGRADE_TO_SHOP_COST,
            summary: `Улучшен до магазина (-${UPGRADE_TO_SHOP_COST}, доступно до 2 кассиров)`
        })

        lastMessage.value = `Точка №${slot.id} улучшена до магазина`
    }

    function buyStock(slotId, {silent = false} = {}) {
        if (simProgress.value.active) return
        const slot = findActiveSlot(slotId)
        if (!slot) return

        const reservedCost = slot.trucks.filter((t) => !t.delivered).length * BATCH_COST + BATCH_COST
        if (money.value < reservedCost) {
            if (!silent) lastMessage.value = `Не хватает денег на закупку (нужно ${BATCH_COST})`
            return
        }

        slot.trucks.push({
            uid: truckSeq++,
            progress: -30,
            delivered: false,
            statusText: '',
            lingerSec: 0
        })
    }

    function toggleSelling(slotId) {
        if (simProgress.value.active) return
        const slot = findActiveSlot(slotId)
        if (!slot) return

        if (!slot.selling && (Number(slot.cashiers) || 0) <= 0) {
            lastMessage.value = `Точка №${slot.id}: чтобы начать продажи, наймите хотя бы одного кассира`
            return
        }

        slot.stock = sumInventoryQty(slot.inventory)
        if (!slot.selling && slot.stock <= 0) {
            lastMessage.value = `Точка №${slot.id}: товар закончился, сделайте закупку`
            return
        }

        slot.selling = !slot.selling
        if (slot.selling && slot.visitors.length === 0) {
            spawnVisitor(slot)
        }
    }

    function setItemPrice(slotId, itemName, newPrice) {
        const slot = findActiveSlot(slotId)
        const entry = slot?.inventory?.[itemName]
        if (!entry) return

        const sanitizedPrice = Math.max(1, Math.round(Number(newPrice) || 1))
        const oldPrice = entry.price
        if (oldPrice === sanitizedPrice) return

        entry.price = sanitizedPrice
        recordOperation(slot, {
            type: 'price_change',
            itemName,
            oldPrice,
            newPrice: sanitizedPrice,
            deltaMoney: 0,
            summary: `Цена «${itemName}»: ${oldPrice} → ${sanitizedPrice}`
        })
    }

    function stepItemPrice(slotId, itemName, delta) {
        const slot = findActiveSlot(slotId)
        const entry = slot?.inventory?.[itemName]
        if (!entry) return
        setItemPrice(slotId, itemName, (Number(entry.price) || 1) + Number(delta || 0))
    }

    // Асинхронная симуляция 12-часовых рабочих дней (08:00–20:00) с процентом выполнения
    async function simulateDays(slotId, days = 3, {autoRestock = simAutoRestock.value} = {}) {
        const slot = findActiveSlot(slotId)
        if (!slot || simProgress.value.active) return {sales: 0, purchases: 0}

        if ((Number(slot.cashiers) || 0) <= 0) {
            lastMessage.value = `Точка №${slot.id}: чтобы начать продажи, наймите хотя бы одного кассира`
            return {sales: 0, purchases: 0}
        }

        const entriesCatalog = catalogEntries.value

        for (const s of slots.value) {
            if (s.type !== 'empty') {
                s.selling = false
                s.visitors = []
                s.trucks = []
            }
        }
        slot.demandAdaptation = normalizeDemandAdaptation(slot.demandAdaptation, slot.history, entriesCatalog)

        const safeDays = Math.max(1, Math.min(30, Math.round(Number(days) || 1)))
        const SIM_FPS = 60
        const SIM_DT = 1 / SIM_FPS
        const ticksPerDay = WORK_DAY_REAL_SECONDS * SIM_FPS
        const totalTicksAllDays = safeDays * ticksPerDay
        const spawnChance = slot.type === 'shop' ? 0.015 : 0.008
        const maxVisitors = getSlotMaxVisitors(slot)
        const visitorSpeed = slot.type === 'shop' ? 45 : 32
        const truckSpeed = 52

        let salesCount = 0
        let purchasesCount = 0
        let salaryTotal = 0
        const startDay = currentDay.value
        const generated = []
        let stopped = false
        let processedTicks = 0

        simProgress.value = {
            active: true,
            slotId,
            daysTotal: safeDays,
            dayCurrent: 1,
            percent: 0,
            label: `День 1 из ${safeDays}`
        }

        const yieldFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))

        try {
            for (let d = 0; d < safeDays && !stopped; d++) {
                const simDay = startDay + d
                let simVisitors = []
                let simTrucks = []

                simProgress.value.dayCurrent = d + 1
                simProgress.value.label = `День ${d + 1} из ${safeDays}`

                for (let tick = 0; tick < ticksPerDay; tick++) {
                    const simMinutes = Math.min(MINUTES_PER_WORK_DAY, tick * SIM_DT * GAME_MINUTES_PER_REAL_SEC)
                    const gameTime = formatMinutesToClock(simMinutes)
                    const currentStock = sumInventoryQty(slot.inventory)

                    const hasPendingTruck = simTrucks.some((t) => !t.delivered)
                    if (autoRestock && currentStock <= 5 && !hasPendingTruck) {
                        const reservedCost = simTrucks.filter((t) => !t.delivered).length * BATCH_COST + BATCH_COST
                        if (money.value >= reservedCost) {
                            simTrucks.push({progress: -30, delivered: false})
                        }
                    }

                    if (currentStock > 0 && simVisitors.length < maxVisitors && Math.random() < spawnChance) {
                        const item = pickWantedItem(slot)
                        simVisitors.push({
                            progress: 70,
                            wantedItemName: item.name,
                            wantedQty: slot.type === 'shop' && Math.random() > 0.5 ? 2 : 1
                        })
                    }

                    const nextVisitors = []
                    for (const v of simVisitors) {
                        v.progress += visitorSpeed * SIM_DT
                        if (v.progress < 100) {
                            nextVisitors.push(v)
                            continue
                        }

                        if (sumInventoryQty(slot.inventory) <= 0) {
                            if (!autoRestock) {
                                stopped = true
                                break
                            }
                            continue
                        }

                        const entry = slot.inventory[v.wantedItemName]?.qty > 0
                            ? slot.inventory[v.wantedItemName]
                            : Object.values(slot.inventory).find((i) => i.qty > 0)
                        if (!entry) continue

                        const sold = Math.min(entry.qty, v.wantedQty)
                        const earned = sold * entry.price
                        entry.qty -= sold
                        slot.revenue += earned
                        money.value += earned
                        salesCount += 1
                        addAdaptationSale(slot, entry.name, sold)

                        generated.push({
                            id: nextOperationId('op_sim'),
                            timestamp: new Date().toISOString(),
                            gameDay: simDay,
                            gameTime,
                            type: 'sale',
                            itemName: entry.name,
                            qty: sold,
                            deltaQty: -sold,
                            unitPrice: entry.price,
                            deltaMoney: earned,
                            summary: `[День ${simDay}, ${gameTime}] Продажа: ${entry.name} ×${sold} по ${entry.price} (+${earned})`
                        })
                    }
                    simVisitors = nextVisitors
                    if (stopped) break

                    const nextTrucks = []
                    for (const t of simTrucks) {
                        t.progress += truckSpeed * SIM_DT
                        if (t.progress < 100) {
                            nextTrucks.push(t)
                            continue
                        }

                        t.delivered = true
                        if (money.value < BATCH_COST) {
                            generated.push({
                                id: nextOperationId('op_sim'),
                                timestamp: new Date().toISOString(),
                                gameDay: simDay,
                                gameTime,
                                type: 'delivery_failed',
                                deltaMoney: 0,
                                summary: `[День ${simDay}, ${gameTime}] Не хватило денег на закупку (${BATCH_COST})`
                            })
                            stopped = true
                            break
                        }

                        money.value -= BATCH_COST
                        const addedTotal = deliverBatchToInventory(slot, entriesCatalog)
                        purchasesCount += 1

                        generated.push({
                            id: nextOperationId('op_sim'),
                            timestamp: new Date().toISOString(),
                            gameDay: simDay,
                            gameTime,
                            type: 'purchase',
                            qtyPerItem: BATCH_QTY,
                            qty: addedTotal,
                            deltaQty: addedTotal,
                            deltaMoney: -BATCH_COST,
                            summary: `[День ${simDay}, ${gameTime}] Закупка: +${BATCH_QTY} каждого (-${BATCH_COST})`
                        })
                    }
                    simTrucks = nextTrucks

                    processedTicks += 1
                    if (processedTicks % 600 === 0) {
                        simProgress.value.percent = Math.min(99, Math.round((processedTicks / totalTicksAllDays) * 100))
                        await yieldFrame()
                    }
                }

                if (!stopped) {
                    salaryTotal += payCashierSalary(slot, simDay, `${WORK_END_HOUR}:00`, generated)
                }
            }

            currentDay.value = startDay + safeDays
            dayMinutes.value = 0
            slot.stock = sumInventoryQty(slot.inventory)

            for (const op of generated) {
                enqueuePendingOperation(slot.id, op)
            }

            const currentHistory = Array.isArray(slot.history) ? slot.history : []
            slot.history = [...generated.reverse(), ...currentHistory].slice(0, HISTORY_LIMIT)

            simProgress.value.percent = 100
            lastMessage.value = `Точка №${slot.id}: пройдено ${safeDays} раб. дн. (${WORK_START_HOUR}:00–${WORK_END_HOUR}:00) — продаж: ${salesCount}, закупок: ${purchasesCount}, зарплаты: -${salaryTotal}`
            return {sales: salesCount, purchases: purchasesCount, salaryTotal}
        } finally {
            simProgress.value = {
                active: false,
                slotId: null,
                daysTotal: 0,
                dayCurrent: 0,
                percent: 0,
                label: ''
            }
            await syncGameState({force: true})
        }
    }

    let lastTime = performance.now()
    let rafId = null

    function step(now) {
        const dt = Math.min(0.1, (now - lastTime) / 1000)
        lastTime = now

        if (simProgress.value.active) {
            rafId = requestAnimationFrame(step)
            return
        }

        if (anySlotSelling.value) {
            dayMinutes.value += dt * GAME_MINUTES_PER_REAL_SEC

            if (dayMinutes.value >= MINUTES_PER_WORK_DAY) {
                const finishedDay = currentDay.value
                let daySalaryTotal = 0

                for (const s of slots.value) {
                    if (s.type !== 'empty') {
                        daySalaryTotal += payCashierSalary(s, finishedDay, `${WORK_END_HOUR}:00`)
                        s.selling = false
                        s.visitors = []
                        s.trucks = []
                    }
                }

                currentDay.value += 1
                dayMinutes.value = 0
                lastMessage.value = `Рабочий день ${finishedDay} завершён (${WORK_END_HOUR}:00). Выплачена зарплата кассирам: -${daySalaryTotal}. Наступило утро дня ${currentDay.value} (${WORK_START_HOUR}:00).`
            }
        }

        const entriesCatalog = catalogEntries.value

        for (const slot of slots.value) {
            if (slot.type === 'empty') continue

            if (slot.selling && (Number(slot.cashiers) || 0) <= 0) {
                slot.selling = false
                slot.visitors = []
            }

            slot.stock = sumInventoryQty(slot.inventory)
            const maxVisitors = getSlotMaxVisitors(slot)

            const hasPendingTruck = (slot.trucks || []).some((t) => !t.delivered)
            if (simAutoRestock.value && slot.stock <= 5 && !hasPendingTruck) {
                buyStock(slot.id, {silent: true})
            }

            if (
                slot.selling &&
                (Number(slot.cashiers) || 0) > 0 &&
                slot.stock > 0 &&
                slot.visitors.length < maxVisitors &&
                Math.random() < (slot.type === 'shop' ? 0.015 : 0.008)
            ) {
                spawnVisitor(slot)
            }

            const visitorSpeed = slot.type === 'shop' ? 45 : 32
            const nextVisitors = []

            for (const v of slot.visitors) {
                if (v.done) {
                    v.lingerSec = (v.lingerSec || 0) + dt
                    if (v.lingerSec < LINGER_DURATION_SEC) nextVisitors.push(v)
                    continue
                }

                v.progress = Math.min(100, v.progress + visitorSpeed * dt)
                if (v.progress >= 100) {
                    if (sumInventoryQty(slot.inventory) <= 0) {
                        v.boughtText = 'Нет товара'
                        v.done = true
                        slot.selling = false
                        slot.stock = 0
                        lastMessage.value = `Точка №${slot.id}: товар закончился — нужна закупка`
                    } else if (!slot.selling) {
                        v.done = true
                        v.lingerSec = 999
                    } else {
                        const entry = slot.inventory[v.wantedItemName]?.qty > 0
                            ? slot.inventory[v.wantedItemName]
                            : Object.values(slot.inventory).find((i) => i.qty > 0)

                        if (entry) {
                            const sold = Math.min(entry.qty, v.wantedQty)
                            const earned = sold * entry.price
                            entry.qty -= sold
                            slot.stock = sumInventoryQty(slot.inventory)
                            slot.revenue += earned
                            money.value += earned
                            v.boughtText = `${entry.name} ×${sold}`
                            v.done = true
                            addAdaptationSale(slot, entry.name, sold)

                            recordOperation(slot, {
                                type: 'sale',
                                itemName: entry.name,
                                qty: sold,
                                deltaQty: -sold,
                                unitPrice: entry.price,
                                deltaMoney: earned,
                                summary: `Продажа: ${entry.name} ×${sold} по ${entry.price} (+${earned})`
                            })

                            if (slot.stock <= 0) {
                                slot.selling = false
                                lastMessage.value = `Точка №${slot.id}: товар закончился — сделайте закупку`
                            }
                        }
                    }
                }
                nextVisitors.push(v)
            }
            slot.visitors = nextVisitors

            const truckSpeed = 52
            const nextTrucks = []

            for (const t of slot.trucks || []) {
                if (t.delivered) {
                    t.lingerSec = (t.lingerSec || 0) + dt
                    if (t.lingerSec < LINGER_DURATION_SEC) nextTrucks.push(t)
                    continue
                }

                t.progress = Math.min(100, t.progress + truckSpeed * dt)
                if (t.progress >= 100) {
                    t.delivered = true
                    if (money.value < BATCH_COST) {
                        t.statusText = 'Не хватило денег'
                        recordOperation(slot, {
                            type: 'delivery_failed',
                            deltaMoney: 0,
                            summary: `Неудачная закупка: не хватило ${BATCH_COST}`
                        })
                        lastMessage.value = `Фура приехала к точке №${slot.id}, но не хватило денег на закупку`
                    } else {
                        money.value -= BATCH_COST
                        const addedTotal = deliverBatchToInventory(slot, entriesCatalog)
                        slot.stock = sumInventoryQty(slot.inventory)
                        t.statusText = `Закупка +${addedTotal} ед. товара`

                        recordOperation(slot, {
                            type: 'purchase',
                            qtyPerItem: BATCH_QTY,
                            qty: addedTotal,
                            deltaQty: addedTotal,
                            deltaMoney: -BATCH_COST,
                            summary: `Закупка: +${BATCH_QTY} каждого (+${addedTotal} шт., -${BATCH_COST})`
                        })
                    }
                }
                nextTrucks.push(t)
            }
            slot.trucks = nextTrucks
        }

        rafId = requestAnimationFrame(step)
    }

    function handleVisibilityChange() {
        if (document.visibilityState === 'hidden') {
            flushSyncOnUnload()
            void syncGameState({force: true})
        } else if (document.visibilityState === 'visible') {
            void syncOnReload()
        }
    }

    function handlePageShow(event) {
        if (event?.persisted) {
            void syncOnReload()
        }
    }

    function attachLifecycleListeners() {
        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', handleVisibilityChange)
        }
        if (typeof window !== 'undefined') {
            window.addEventListener('pagehide', flushSyncOnUnload)
            window.addEventListener('beforeunload', flushSyncOnUnload)
            window.addEventListener('pageshow', handlePageShow)
        }
    }

    function detachLifecycleListeners() {
        if (typeof document !== 'undefined') {
            document.removeEventListener('visibilitychange', handleVisibilityChange)
        }
        if (typeof window !== 'undefined') {
            window.removeEventListener('pagehide', flushSyncOnUnload)
            window.removeEventListener('beforeunload', flushSyncOnUnload)
            window.removeEventListener('pageshow', handlePageShow)
        }
    }

    rafId = requestAnimationFrame(step)
    syncTimerId = window.setInterval(() => {
        void syncGameState()
    }, SYNC_INTERVAL_MS)
    attachLifecycleListeners()

    void fetchCatalog()
    void syncOnReload()

    onBeforeUnmount(() => {
        isDisposed = true
        cancelAnimationFrame(rafId)
        if (syncTimerId !== null) {
            clearInterval(syncTimerId)
            syncTimerId = null
        }
        detachLifecycleListeners()
        flushSyncOnUnload()
        void syncGameState({force: true})
    })

    async function resetGame() {
        money.value = 800
        playerWallet.value = 0
        currentDay.value = 1
        dayMinutes.value = 0
        slots.value = createDefaultSlots(catalog.value)
        pendingOperationsBySlot.value = {1: [], 2: [], 3: []}
        touchLocalState()
        lastMessage.value = 'Прогресс сброшен'
        try {
            const res = await fetch(`${API_BASE}/reset`, {method: 'POST'})
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            await loadGameStateFromServer({preservePending: false})
        } catch {
            await syncGameState({force: true})
        }
    }

    watch(
        [money, playerWallet, slots, simAutoRestock, currentDay, dayMinutes],
        () => {
            touchLocalState()
        },
        {deep: true}
    )

    return {
        catalog,
        fetchCatalog,
        money,
        playerWallet,
        slots,
        currentDay,
        currentTimeLabel,
        isWorkingHours,
        stallsCount,
        shopsCount,
        emptyCount,
        totalRevenue,
        totalCashiers,
        stallCost: STALL_COST,
        upgradeToShopCost: UPGRADE_TO_SHOP_COST,
        cashierCost: CASHIER_COST,
        cashierDailySalary: CASHIER_DAILY_SALARY,
        getMaxCashiersForType,
        getSlotMaxVisitors,
        batchQty: BATCH_QTY,
        batchTotalQty,
        batchCost: BATCH_COST,
        lastMessage,
        simAutoRestock,
        simProgress,
        syncStatus,
        setSimAutoRestock,
        formatOperationTime,
        getSlotReconciliation,
        getSlotDemandReport,
        resetDemandAdaptation,
        withdrawToPlayer,
        hireCashier,
        simulateDays,
        addProductToCatalog,
        deleteProductFromCatalog,
        syncGameState,
        syncOnReload,
        loadGameStateFromServer,
        setItemPrice,
        stepItemPrice,
        buildStall,
        upgradeToShop,
        buyStock,
        toggleSelling,
        resetGame
    }
})
