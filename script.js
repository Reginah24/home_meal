// Family Meal Planner - Client-side app with localStorage persistence

;(function () {
  const STORAGE_KEYS = {
    dishes: 'mp_dishes',
    settings: 'mp_settings',
    schedule: 'mp_schedule',
  }

  const $ = (sel, root = document) => root.querySelector(sel)
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel))

  const state = {
    dishes: [], // {id,name,category,mealTypes["breakfast"|"lunch"|"dinner"]}
    settings: { days: 7, noRepeat: 3, mealsPerDay: { breakfast: true, lunch: true, dinner: true } },
    schedule: null, // {days, mealOrder, cells: Array<DayRow>}; DayRow: { [meal]: {dishId, locked}}
  }

  // --- Storage helpers ---
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)) } catch {}
  }
  function load(key, fallback) {
    try {
      const v = localStorage.getItem(key)
      return v ? JSON.parse(v) : fallback
    } catch { return fallback }
  }

  // --- Init ---
  function init() {
    state.dishes = load(STORAGE_KEYS.dishes, [])
    state.settings = Object.assign(state.settings, load(STORAGE_KEYS.settings, {}))
    state.schedule = load(STORAGE_KEYS.schedule, null)

    bindUI()
    renderDishes()
    applySettingsToUI()
    renderSchedule()
  }

  // --- UI Binding ---
  function bindUI() {
    const dishForm = $('#dishForm')
    dishForm.addEventListener('submit', (e) => {
      e.preventDefault()
      const name = $('#dishName').value.trim()
      if (!name) return
      const category = $('#dishCategory').value.trim()
      const mealTypes = $$('input[name="mt"]:checked', dishForm).map((i) => i.value)
      if (mealTypes.length === 0) {
        alert('Select at least one meal type for the dish.')
        return
      }
      addDish({ name, category, mealTypes })
      dishForm.reset()
      // Dinner default checked after reset
      $$('input[name="mt"]', dishForm).forEach((i) => (i.checked = i.value === 'dinner'))
      $('#dishName').focus()
    })

    $('#daysInput').addEventListener('input', () => {
      const days = clamp(parseInt($('#daysInput').value || '7', 10), 1, 14)
      state.settings.days = days
      persistSettings()
    })
    $('#noRepeatInput').addEventListener('input', () => {
      const n = clamp(parseInt($('#noRepeatInput').value || '3', 10), 0, 7)
      state.settings.noRepeat = n
      persistSettings()
    })
    $('#mpdBreakfast').addEventListener('change', onMealToggle)
    $('#mpdLunch').addEventListener('change', onMealToggle)
    $('#mpdDinner').addEventListener('change', onMealToggle)

    $('#generateBtn').addEventListener('click', () => {
      if (state.dishes.length === 0) {
        alert('Add some dishes first!')
        return
      }
      generateSchedule()
      renderSchedule()
      save(STORAGE_KEYS.schedule, state.schedule)
    })

    $('#clearScheduleBtn').addEventListener('click', () => {
      state.schedule = emptySchedule()
      renderSchedule()
      save(STORAGE_KEYS.schedule, state.schedule)
    })

    $('#exportCsvBtn').addEventListener('click', exportCSV)
    $('#exportJsonBtn').addEventListener('click', exportJSON)
    $('#importJsonInput').addEventListener('change', importJSON)
    $('#printBtn').addEventListener('click', () => window.print())
  }

  function onMealToggle() {
    const b = $('#mpdBreakfast').checked
    const l = $('#mpdLunch').checked
    const d = $('#mpdDinner').checked
    // Ensure at least one meal per day
    if (!b && !l && !d) {
      this.checked = true
      return
    }
    state.settings.mealsPerDay = { breakfast: b, lunch: l, dinner: d }
    persistSettings()
  }

  function persistSettings() {
    save(STORAGE_KEYS.settings, state.settings)
  }

  function applySettingsToUI() {
    $('#daysInput').value = state.settings.days
    $('#noRepeatInput').value = state.settings.noRepeat
    $('#mpdBreakfast').checked = !!state.settings.mealsPerDay.breakfast
    $('#mpdLunch').checked = !!state.settings.mealsPerDay.lunch
    $('#mpdDinner').checked = !!state.settings.mealsPerDay.dinner
  }

  // --- Dishes ---
  function addDish({ name, category = '', mealTypes }) {
    const id = cryptoRandomId()
    const dish = { id, name, category, mealTypes }
    state.dishes.push(dish)
    save(STORAGE_KEYS.dishes, state.dishes)
    renderDishes()
  }

  function removeDish(id) {
    state.dishes = state.dishes.filter((d) => d.id !== id)
    save(STORAGE_KEYS.dishes, state.dishes)
    // Also purge from schedule
    if (state.schedule) {
      for (const row of state.schedule.cells) {
        for (const meal of state.schedule.mealOrder) {
          if (row[meal] && row[meal].dishId === id) {
            row[meal] = { dishId: null, locked: false }
          }
        }
      }
      save(STORAGE_KEYS.schedule, state.schedule)
      renderSchedule()
    }
    renderDishes()
  }

  function renderDishes() {
    const container = $('#dishList')
    container.innerHTML = ''
    if (state.dishes.length === 0) {
      container.innerHTML = '<p class="muted">No dishes yet. Add some above.</p>'
      return
    }
    for (const d of state.dishes) {
      const el = document.createElement('span')
      el.className = 'chip'
      const cat = d.category ? `<span class="meta">· ${escapeHtml(d.category)}</span>` : ''
      const mts = d.mealTypes.join(', ')
      el.innerHTML = `${escapeHtml(d.name)} ${cat} <span class="meta">(${mts})</span> <button title="Remove" aria-label="Remove">✕</button>`
      el.lastElementChild.addEventListener('click', () => removeDish(d.id))
      container.appendChild(el)
    }
  }

  // --- Schedule ---
  function emptySchedule() {
    const mealOrder = ['breakfast', 'lunch', 'dinner'].filter((m) => state.settings.mealsPerDay[m])
    const cells = Array.from({ length: state.settings.days }, () => {
      const row = {}
      for (const m of mealOrder) row[m] = { dishId: null, locked: false }
      return row
    })
    return { days: state.settings.days, mealOrder, cells }
  }

  function generateSchedule() {
    const settings = state.settings
    const mealOrder = ['breakfast', 'lunch', 'dinner'].filter((m) => settings.mealsPerDay[m])
    if (!state.schedule || state.schedule.mealOrder.join(',') !== mealOrder.join(',') || state.schedule.days !== settings.days) {
      state.schedule = emptySchedule()
    }
    const schedule = state.schedule

    // Precompute eligible dishes per meal
    const eligibleByMeal = {}
    for (const m of mealOrder) {
      eligibleByMeal[m] = state.dishes.filter((d) => d.mealTypes.includes(m))
    }

    const usageCount = new Map() // key: dishId|meal -> count
    const recentWindow = settings.noRepeat

    // Seed usage from existing schedule (locked and unlocked) to bias toward variety
    for (let day = 0; day < schedule.days; day++) {
      const row = schedule.cells[day]
      for (const meal of mealOrder) {
        const cell = row[meal]
        if (cell && cell.dishId) inc(usageCount, key(cell.dishId, meal))
      }
    }

    for (let day = 0; day < schedule.days; day++) {
      const row = schedule.cells[day]
      for (const meal of mealOrder) {
        const cell = row[meal]
        if (cell.locked && cell.dishId) continue

        const pool = eligibleByMeal[meal]
        if (pool.length === 0) { row[meal] = { dishId: null, locked: false }; continue }

        // Build recent set for the window
        const recentDishIds = new Set()
        for (let back = 1; back <= recentWindow; back++) {
          const pd = day - back
          if (pd < 0) break
          const prevCell = schedule.cells[pd]?.[meal]
          if (prevCell?.dishId) recentDishIds.add(prevCell.dishId)
        }

        let candidates = pool.filter((d) => !recentDishIds.has(d.id))
        if (candidates.length === 0) candidates = pool.slice() // relax if impossible

        // Prefer least-used for this meal type
        candidates.sort((a, b) => (get(usageCount, key(a.id, meal)) - get(usageCount, key(b.id, meal))))

        // Take one of the least used (top quartile) randomly for variety
        const quart = Math.max(1, Math.floor(candidates.length / 4))
        const pick = candidates[Math.floor(Math.random() * quart)] || candidates[0]

        row[meal] = { dishId: pick.id, locked: false }
        inc(usageCount, key(pick.id, meal))
      }
    }
  }

  function renderSchedule() {
    const table = $('#scheduleTable')
    const sched = state.schedule || emptySchedule()
    state.schedule = sched // ensure existence
    const mealOrder = sched.mealOrder

    // Build header
    const thead = document.createElement('thead')
    const headRow = document.createElement('tr')
    headRow.appendChild(el('th', 'Day'))
    for (const m of mealOrder) headRow.appendChild(el('th', titleCase(m)))
    thead.appendChild(headRow)

    const tbody = document.createElement('tbody')
    for (let day = 0; day < sched.days; day++) {
      const tr = document.createElement('tr')
      tr.appendChild(el('th', `Day ${day + 1}`))
      for (const meal of mealOrder) {
        const td = document.createElement('td')
        const cell = sched.cells[day][meal]
        const dish = state.dishes.find((d) => d.id === cell.dishId)

        const head = document.createElement('div')
        head.className = 'cell-head'
        const name = document.createElement('div')
        name.innerHTML = dish ? `<div class="name">${escapeHtml(dish.name)}</div>` + (dish.category ? `<div class="category">${escapeHtml(dish.category)}</div>` : '') : '<div class="name muted">–</div>'
        const actions = document.createElement('div')
        actions.className = 'cell-actions'
        const lockBtn = document.createElement('button')
        lockBtn.className = 'lock' + (cell.locked ? ' locked' : '')
        lockBtn.title = cell.locked ? 'Unlock' : 'Lock this meal'
        lockBtn.textContent = cell.locked ? '🔒' : '🔓'
        lockBtn.addEventListener('click', () => {
          cell.locked = !cell.locked
          save(STORAGE_KEYS.schedule, state.schedule)
          renderSchedule()
        })
        const editBtn = document.createElement('button')
        editBtn.className = 'edit'
        editBtn.textContent = 'Edit'
        editBtn.title = 'Choose a different dish'
        editBtn.addEventListener('click', () => {
          showCellEditor(td, day, meal)
        })
        actions.appendChild(editBtn)
        actions.appendChild(lockBtn)
        head.appendChild(name)
        head.appendChild(actions)
        td.appendChild(head)

        tr.appendChild(td)
      }
      tbody.appendChild(tr)
    }

    table.replaceChildren(thead, tbody)
  }

  function showCellEditor(td, day, meal) {
    // Remove existing selects
    $$('select', td).forEach((s) => s.remove())
    const sched = state.schedule
    const recentWindow = state.settings.noRepeat
    const pool = state.dishes.filter((d) => d.mealTypes.includes(meal))
    const select = document.createElement('select')
    const currentId = sched.cells[day][meal]?.dishId || ''
    const recentSet = new Set()
    for (let back = 1; back <= recentWindow; back++) {
      const pd = day - back
      if (pd < 0) break
      const prevCell = sched.cells[pd]?.[meal]
      if (prevCell?.dishId) recentSet.add(prevCell.dishId)
    }
    const makeOpt = (id, label, disabled = false) => {
      const o = document.createElement('option')
      o.value = id
      o.textContent = label
      o.disabled = disabled
      return o
    }
    select.appendChild(makeOpt('', '— Clear —'))
    for (const d of pool) {
      const lab = d.category ? `${d.name} · ${d.category}` : d.name
      const disabled = recentSet.has(d.id)
      const opt = makeOpt(d.id, lab, false)
      if (d.id === currentId) opt.selected = true
      // We won’t disable, but we’ll mark recently used
      if (disabled) opt.textContent += ' (recent)'
      select.appendChild(opt)
    }
    select.addEventListener('change', () => {
      const v = select.value || null
      state.schedule.cells[day][meal].dishId = v
      save(STORAGE_KEYS.schedule, state.schedule)
      renderSchedule()
    })
    td.appendChild(select)
    select.focus()
  }

  // --- Export / Import ---
  function exportCSV() {
    const sched = state.schedule || emptySchedule()
    const lines = []
    lines.push(['Day', ...sched.mealOrder.map((m) => titleCase(m))].join(','))
    for (let day = 0; day < sched.days; day++) {
      const row = [String(day + 1)]
      for (const meal of sched.mealOrder) {
        const dish = state.dishes.find((d) => d.id === sched.cells[day][meal]?.dishId)
        row.push(csvEscape(dish ? dish.name : ''))
      }
      lines.push(row.join(','))
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' })
    downloadBlob(blob, 'meal-plan.csv')
  }

  function exportJSON() {
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      dishes: state.dishes,
      settings: state.settings,
      schedule: state.schedule,
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    downloadBlob(blob, 'meal-planner-backup.json')
  }

  function importJSON(e) {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result))
        if (!data || typeof data !== 'object') throw new Error('Invalid file')
        if (!Array.isArray(data.dishes)) throw new Error('Missing dishes')
        state.dishes = data.dishes
        state.settings = Object.assign(state.settings, data.settings || {})
        state.schedule = data.schedule || emptySchedule()
        save(STORAGE_KEYS.dishes, state.dishes)
        save(STORAGE_KEYS.settings, state.settings)
        save(STORAGE_KEYS.schedule, state.schedule)
        applySettingsToUI()
        renderDishes()
        renderSchedule()
      } catch (err) {
        alert('Could not import file: ' + err.message)
      }
      e.target.value = ''
    }
    reader.readAsText(file)
  }

  // --- Helpers ---
  function el(tag, text) { const n = document.createElement(tag); if (text) n.textContent = text; return n }
  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;','\'':'&#39;'}[c])) }
  function csvEscape(s) { const t = '"' + String(s).replace(/"/g, '""') + '"'; return t }
  function titleCase(s) { return s.charAt(0).toUpperCase() + s.slice(1) }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)) }
  function key(id, meal) { return `${id}|${meal}` }
  function inc(map, k) { map.set(k, (map.get(k) || 0) + 1) }
  function get(map, k) { return map.get(k) || 0 }
  function cryptoRandomId() { try { return crypto.randomUUID() } catch { return 'id-' + Math.random().toString(36).slice(2) } }
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 500)
  }

  // Kick off
  document.addEventListener('DOMContentLoaded', init)
})()
