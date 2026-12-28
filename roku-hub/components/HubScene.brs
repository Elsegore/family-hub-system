' Hub scene: fetch hub JSON from DATA_URL with a Task node, poll every 60
' seconds, render the current page widgets on the family 10 x 7 grid with
' the family theme, rotate slideshow photos at the configured seconds, and
' dim at night. Display only: no dollar values on TV, ever.
'
' Grid geometry (1280 x 720): 10 columns x 7 rows, each cell 128 x 102 px,
' cards sit inset 4 px (8 px gap between neighbours). Overlapping widgets
' are allowed: later layout entries draw on top (Roku child order).
'
' DATA_URL is the hub worker endpoint (calendar-worker, GET /hub.json):
'   "https://family-calendar.family-hub-calendar-worker.workers.dev/hub.json"
' Leave blank to show the built-in demo data.
const DATA_URL = "https://family-calendar.family-hub-calendar-worker.workers.dev/hub.json"
const GRID_COLS = 10
const GRID_ROWS = 7
const CELL_W = 128
const CELL_H = 102
const CARD_INSET = 4
const CARD_GAP = 8
const GRID_MAX_ITEMS = 12

sub init()
    m.bg = m.top.findNode("bg")
    m.bgPhoto = m.top.findNode("bgPhoto")
    m.bgOverlay = m.top.findNode("bgOverlay")
    m.slidePhoto = m.top.findNode("slidePhoto")
    m.slideShade = m.top.findNode("slideShade")
    m.slideFootShade = m.top.findNode("slideFootShade")
    m.nightShade = m.top.findNode("nightShade")
    m.content = m.top.findNode("content")
    m.gridLayer = m.top.findNode("gridLayer")
    m.footer = m.top.findNode("footer")
    m.tick = m.top.findNode("tick")
    m.poll = m.top.findNode("poll")
    m.rotate = m.top.findNode("rotate")
    m.pool = []

    m.data = demoData()
    m.photoIndex = 0
    m.photoSig = ""
    m.slideUri = ""
    m.bgUri = ""
    m.offline = false
    m.fetchInFlight = false
    m.usingDemo = (DATA_URL = "")
    m.lastGood = ""

    m.task = CreateObject("roSGNode", "FetchTask")
    m.task.observeField("result", "onFetchResult")
    m.top.appendChild(m.task)

    m.weatherTask = CreateObject("roSGNode", "WeatherTask")
    m.weatherTask.observeField("result", "onWeatherResult")
    m.top.appendChild(m.weatherTask)
    m.weatherDays = []
    m.weatherError = ""
    m.weatherKey = ""
    m.weatherFetchedAt = 0

    m.tick.observeField("fire", "onTick")
    m.poll.observeField("fire", "onPoll")
    m.rotate.observeField("fire", "onRotate")
    m.tick.control = "start"
    m.poll.control = "start"
    m.rotate.control = "start"

    render()
    if not m.usingDemo then
        fetchNow()
    end if
end sub

function demoData() as object
    return {
        version: 1,
        theme: {
            bg: "0xE6F2E4FF", bg2: "0xFDF0ECFF", card: "0xFFFFFFFF", ink: "0x0E3B24FF",
            muted: "0x6B7D6FFF", accent: "0xC1121FFF", chip: "0xFDE8ECFF", gold: "0xFFB703FF",
            backgroundImage: "", backgroundOverlay: 0
        },
        currentPage: "Main hub",
        currentPageId: "main",
        widgets: ["calendar", "chores", "clock", "stars", "notes", "countdown", "shopping"],
        layout: [
            { widget: "calendar", col: 0, row: 0, w: 4, h: 4 },
            { widget: "chores", col: 4, row: 0, w: 4, h: 4 },
            { widget: "clock", col: 8, row: 0, w: 2, h: 2 },
            { widget: "stars", col: 8, row: 2, w: 2, h: 2 },
            { widget: "notes", col: 0, row: 4, w: 2, h: 3 },
            { widget: "countdown", col: 2, row: 4, w: 3, h: 3 },
            { widget: "shopping", col: 5, row: 4, w: 5, h: 3 }
        ],
        pages: [
            { id: "main", name: "Main hub", type: "widgets",
              widgets: ["calendar", "chores", "clock", "stars", "notes", "countdown", "shopping"],
              layout: [
                { widget: "calendar", col: 0, row: 0, w: 4, h: 4 },
                { widget: "chores", col: 4, row: 0, w: 4, h: 4 },
                { widget: "clock", col: 8, row: 0, w: 2, h: 2 },
                { widget: "stars", col: 8, row: 2, w: 2, h: 2 },
                { widget: "notes", col: 0, row: 4, w: 2, h: 3 },
                { widget: "countdown", col: 2, row: 4, w: 3, h: 3 },
                { widget: "shopping", col: 5, row: 4, w: 5, h: 3 }
              ] },
            { id: "slideshow", name: "Slideshow", type: "slideshow", widgets: ["photos"], layout: [] },
            { id: "night", name: "Night dim", type: "night", widgets: ["clock", "calendar"],
              layout: [
                { widget: "clock", col: 0, row: 0, w: 3, h: 2 },
                { widget: "calendar", col: 3, row: 0, w: 5, h: 4 }
              ] }
        ],
        calendar: ["Christmas Day - Fri Dec 25", "Back to school - Mon Jan 4"],
        chores: ["Brush teeth before bed", "Dishes", "Shower", "Clean Litter (waiting to rate)"],
        claraStars: 37,
        shopping: ["Milk", "Eggs", "Cat litter"],
        todo: ["Milk", "Eggs", "Cat litter"],
        weather: { label: "", lat: invalid, lon: invalid, units: "fahrenheit" },
        calendarEvents: [],
        dinner: ["Tonight: No dinner planned"],
        timers: [
            { id: "demo-new-year", title: "New Year", icon: "🎉", targetAt: "2027-01-01T06:00:00.000Z" }
        ],
        photos: [],
        slideshow: { enabled: true, secondsPerPhoto: 8 },
        nightDim: { enabled: true, start: "9:00 PM", end: "7:00 AM", startHour: 21, endHour: 7 },
        notes: "Back to school Jan 4"
    }
end function

' ---------- timers + fetching ----------

sub onTick()
    render()
end sub

sub onPoll()
    fetchNow()
    maybeFetchWeather()
end sub

sub fetchNow()
    if m.usingDemo or m.fetchInFlight then return
    m.fetchInFlight = true
    url = DATA_URL
    if Instr(1, url, "?") > 0 then
        url = url + "&ts="
    else
        url = url + "?ts="
    end if
    url = url + CreateObject("roDateTime").asSeconds().toStr()
    m.task.url = url
    m.task.control = "RUN"
end sub

sub onFetchResult()
    m.fetchInFlight = false
    res = m.task.result
    if res = invalid then return
    if res.ok <> true then
        m.offline = true
        render()
        return
    end if
    parsed = ParseJson(res.body)
    if type(parsed) <> "roAssociativeArray" then
        m.offline = true
        render()
        return
    end if
    ' A hub document always has version + generatedAt. Anything else (e.g. an
    ' error JSON body) is ignored so the last good display stays up.
    if parsed.version = invalid and parsed.generatedAt = invalid then
        m.offline = true
        render()
        return
    end if
    applyData(parsed)
    m.offline = false
    m.lastGood = timeString()
    render()
end sub

sub applyData(raw as object)
    d = normalizeData(raw)
    newSig = joinSep(d.photos, "|")
    if newSig <> m.photoSig then
        m.photoSig = newSig
        m.photoIndex = 0
        m.slideUri = ""
    end if
    m.data = d
    applyRotateTimer()
    maybeFetchWeather()
end sub

sub applyRotateTimer()
    secs = 8
    if m.data <> invalid and m.data.slideshow <> invalid then
        secs = m.data.slideshow.secondsPerPhoto
    end if
    if secs < 2 then secs = 2
    if secs > 3600 then secs = 3600
    if m.rotate.duration <> secs then
        m.rotate.control = "stop"
        m.rotate.duration = secs
        m.rotate.control = "start"
    end if
end sub

sub onRotate()
    if not slideshowActive() then return
    photos = m.data.photos
    if photos = invalid or photos.count() = 0 then return
    m.photoIndex = (m.photoIndex + 1) mod photos.count()
    render()
end sub

function slideshowActive() as boolean
    if m.data = invalid then return false
    page = currentPage()
    if page = invalid then return false
    if page.type <> "slideshow" then return false
    photos = m.data.photos
    if photos = invalid or photos.count() = 0 then return false
    if m.data.slideshow <> invalid and m.data.slideshow.enabled = false then return false
    return true
end function

function currentPage() as dynamic
    if m.data = invalid then return invalid
    pages = m.data.pages
    if pages <> invalid and pages.count() > 0 then
        for each p in pages
            if p.id = m.data.currentPageId then return p
        end for
        return pages[0]
    end if
    pg = { id: "main", name: m.data.currentPage, type: "widgets", widgets: m.data.widgets }
    if m.data.layout <> invalid and type(m.data.layout) = "roArray" and m.data.layout.count() > 0 then
        pg.layout = m.data.layout
    end if
    return pg
end function

' ---------- rendering ----------

sub render()
    if m.data = invalid then return
    now = CreateObject("roDateTime")
    now.toLocalTime()
    nightOn = isNightTime(now.getHours())
    theme = m.data.theme
    page = currentPage()
    pageName = m.data.currentPage
    pageType = "widgets"
    if page <> invalid then
        if page.name <> "" then pageName = page.name
        if page.type <> "" then pageType = page.type
    end if

    ' Background color + optional custom background image with white overlay
    m.bg.color = theme.bg
    img = theme.backgroundImage
    if img <> m.bgUri then
        m.bgUri = img
        m.bgPhoto.uri = img
        m.bgPhoto.visible = (img <> "")
    end if
    overlay = theme.backgroundOverlay
    if img <> "" and overlay > 0 then
        m.bgOverlay.visible = true
        m.bgOverlay.opacity = overlay
    else
        m.bgOverlay.visible = false
    end if

    ' Night dim: a black overlay above everything (pages, cards, photos)
    m.nightShade.visible = nightOn

    photos = m.data.photos
    showSlide = false
    if pageType = "slideshow" and photos <> invalid and photos.count() > 0 then
        showSlide = true
    end if

    if showSlide then
        ' Full-screen photo slideshow (photo changes on the rotate timer)
        m.slidePhoto.visible = true
        m.slideShade.visible = true
        m.slideFootShade.visible = true
        if m.photoIndex < 0 or m.photoIndex >= photos.count() then m.photoIndex = 0
        uri = photos[m.photoIndex]
        if uri <> m.slideUri then
            m.slideUri = uri
            m.slidePhoto.uri = uri
        end if
        hideGrid()
        m.footer.color = "0xFFFFFFFF"
        idx = m.photoIndex + 1
        total = photos.count()
        label = "Slideshow"
        if m.data.slideshow <> invalid and m.data.slideshow.enabled = false then
            label = "Slideshow paused"
        end if
        label = label + " - photo " + idx.toStr() + " of " + total.toStr()
        m.footer.text = footerText(label, nightOn)
    else
        m.slidePhoto.visible = false
        m.slideShade.visible = false
        m.slideFootShade.visible = false
        m.slideUri = ""
        m.footer.color = theme.muted
        if pageType = "slideshow" then
            hideGrid()
            renderMessage("SLIDESHOW", "No slideshow photos yet.", "Add photo URLs in Parent -> TV.")
        else
            renderPage(page)
        end if
        m.footer.text = footerText("", nightOn)
    end if
end sub

sub hideGrid()
    if m.pool = invalid then return
    for each c in m.pool
        c.group.visible = false
    end for
end sub

function makeCardNode() as object
    g = CreateObject("roSGNode", "Group")
    g.visible = false
    card = CreateObject("roSGNode", "Rectangle")
    card.width = 100
    card.height = 100
    card.color = "0xFFFFFFFF"
    head = CreateObject("roSGNode", "Label")
    head.font = "font:SmallBoldSystemFont"
    head.color = "0xC1121FFF"
    head.text = ""
    body = CreateObject("roSGNode", "Label")
    body.font = "font:MediumSystemFont"
    body.color = "0x0E3B24FF"
    body.wrap = true
    body.text = ""
    g.appendChild(card)
    g.appendChild(head)
    g.appendChild(body)
    m.gridLayer.appendChild(g)
    return { group: g, card: card, head: head, body: body }
end function

sub ensurePool(n as integer)
    if m.pool = invalid then m.pool = []
    if m.pool.count() < n then
        for i = m.pool.count() to n - 1
            m.pool.push(makeCardNode())
        end for
    end if
end sub

sub hidePoolFrom(startIdx as integer)
    for i = startIdx to m.pool.count() - 1
        m.pool[i].group.visible = false
    end for
end sub

sub renderMessage(head as string, line1 as string, line2 as string)
    ensurePool(1)
    hidePoolFrom(1)
    c = m.pool[0]
    theme = m.data.theme
    x = CELL_W + CARD_INSET
    y = CELL_H * 2 + CARD_INSET
    w = CELL_W * 8 - CARD_GAP
    h = CELL_H * 3 - CARD_GAP
    c.group.visible = true
    c.group.translation = [x, y]
    c.card.width = w
    c.card.height = h
    c.card.color = theme.card
    c.head.visible = true
    c.head.font = "font:SmallBoldSystemFont"
    c.head.color = theme.accent
    c.head.horizAlign = "left"
    c.head.translation = [24, 22]
    c.head.width = w - 48
    c.head.height = 28
    c.head.text = head
    c.body.visible = true
    c.body.font = "font:MediumSystemFont"
    c.body.color = theme.ink
    c.body.translation = [24, 62]
    c.body.width = w - 48
    c.body.height = h - 84
    c.body.text = line1 + Chr(10) + line2
end sub

sub renderPage(page as dynamic)
    layout = layoutForPage(page)
    n = layout.count()
    pageName = ""
    if page <> invalid and page.name <> invalid then pageName = page.name
    if n = 0 then
        renderMessage(UCase(pageName), "No widgets on this page yet.", "Pick widgets or another page in Parent -> TV.")
        return
    end if
    ensurePool(n)
    hidePoolFrom(n)
    theme = m.data.theme
    for i = 0 to n - 1
        e = layout[i]
        c = m.pool[i]
        cw = e.w * CELL_W - CARD_GAP
        ch = e.h * CELL_H - CARD_GAP
        c.group.visible = true
        c.group.translation = [e.col * CELL_W + CARD_INSET, e.row * CELL_H + CARD_INSET]
        c.card.width = cw
        c.card.height = ch
        c.card.color = theme.card
        drawWidget(c, e, cw, ch, theme)
    end for
end sub

sub drawWidget(c as object, e as object, cw as integer, ch as integer, theme as object)
    if e.widget = "clock" then
        now = CreateObject("roDateTime")
        now.toLocalTime()
        c.head.visible = true
        c.head.horizAlign = "left"
        c.head.width = cw - 28
        c.head.color = theme.ink
        c.head.text = formatTime12(now.getHours(), now.getMinutes())
        if ch >= 220 then
            c.head.font = "font:LargeBoldSystemFont"
            c.head.translation = [14, 14]
            c.head.height = 52
            by = 74
        else
            c.head.font = "font:MediumBoldSystemFont"
            c.head.translation = [14, 10]
            c.head.height = 30
            by = 44
        end if
        c.body.visible = true
        c.body.font = "font:SmallSystemFont"
        c.body.color = theme.muted
        c.body.translation = [14, by]
        c.body.width = cw - 28
        c.body.height = ch - by - 8
        c.body.text = fitLine(now.asDateString("long"), cw - 28, 7)
        return
    end if

    info = widgetText(e.widget)
    c.head.visible = true
    c.head.font = "font:SmallBoldSystemFont"
    c.head.color = theme.accent
    c.head.horizAlign = "left"
    c.head.translation = [14, 10]
    c.head.width = cw - 28
    c.head.height = 26
    c.head.text = fitLine(info.head, cw - 28, 8)

    maxLines = maxLinesFor(e.h)
    lines = []
    if info.lines <> invalid then
        for each ln in info.lines
            if lines.count() >= maxLines then exit for
            lines.push(fitLine(ln, cw - 28, 9))
        end for
        if info.lines.count() > lines.count() and lines.count() > 0 then
            lines[lines.count() - 1] = "+ " + (info.lines.count() - lines.count()).toStr() + " more"
        end if
    end if

    c.body.visible = true
    if ch < 180 then
        c.body.font = "font:SmallSystemFont"
    else
        c.body.font = "font:MediumSystemFont"
    end if
    c.body.color = theme.ink
    c.body.translation = [14, 40]
    c.body.width = cw - 28
    c.body.height = ch - 48
    c.body.text = joinLines(lines)

    if e.widget = "locations" and m.data.locationMapUrl <> invalid and m.data.locationMapUrl <> "" then
        c.map.visible = true
        c.map.translation = [cx + 10, cy + 40]
        c.map.width = cw - 20
        c.map.height = ch - 90
        c.map.uri = m.data.locationMapUrl
        c.body.translation = [14, ch - 44]
        c.body.height = 40
        c.body.font = "font:SmallSystemFont"
    else if e.widget = "locations" then
        c.map.visible = false
        c.map.uri = ""
    end if
end sub

function maxLinesFor(h as integer) as integer
    if h >= 7 then return 12
    if h >= 6 then return 10
    if h >= 5 then return 8
    if h >= 4 then return 7
    if h >= 3 then return 5
    if h >= 2 then return 3
    return 1
end function

function fitLine(s as dynamic, widthPx as integer, pxPerChar as integer) as string
    if type(s) <> "String" then return ""
    maxChars = Int(widthPx / pxPerChar)
    if maxChars < 4 then maxChars = 4
    if Len(s) <= maxChars then return s
    if maxChars <= 2 then return Left(s, maxChars)
    return Left(s, maxChars - 2) + ".."
end function

' Text for one widget: head + lines (cards 1/2) and a one-line summary (card 3).
function widgetText(k as string) as object
    head = "CALENDAR"
    lines = []
    oneLine = ""

    if k = "calendar" then
        head = "CALENDAR"
        cal = m.data.calendar
        if cal = invalid or cal.count() = 0 then
            lines.push("No events in the next 30 days")
            oneLine = "No events in the next 30 days"
        else
            shown = 0
            for each e in cal
                if shown < 6 then
                    lines.push(e)
                    shown = shown + 1
                end if
            end for
            more = cal.count() - shown
            if more > 0 then lines.push("+ " + more.toStr() + " more")
            shown1 = 0
            for each e in cal
                if shown1 < 2 then
                    if oneLine <> "" then oneLine = oneLine + "  |  "
                    oneLine = oneLine + e
                    shown1 = shown1 + 1
                end if
            end for
            more = cal.count() - shown1
            if more > 0 then oneLine = oneLine + "  |  +" + more.toStr() + " more"
        end if
    else if k = "chores" then
        head = "TODAY'S CHORES"
        ch = m.data.chores
        if ch = invalid or ch.count() = 0 then
            lines.push("No chores today")
            oneLine = "No chores today"
        else
            shown = 0
            for each c in ch
                if shown < 7 then
                    lines.push(c)
                    shown = shown + 1
                end if
            end for
            more = ch.count() - shown
            if more > 0 then lines.push("+ " + more.toStr() + " more")
            shown1 = 0
            for each c in ch
                if shown1 < 3 then
                    if oneLine <> "" then oneLine = oneLine + "  |  "
                    oneLine = oneLine + c
                    shown1 = shown1 + 1
                end if
            end for
            more = ch.count() - shown1
            if more > 0 then oneLine = oneLine + "  |  +" + more.toStr() + " more"
        end if
    else if k = "shopping" or k = "todo" then
        if k = "todo" then
            head = "TO-DO LIST"
        else
            head = "SHOPPING"
        end if
        shList = m.data.shopping
        if k = "todo" and m.data.todo <> invalid then shList = m.data.todo
        if shList = invalid or shList.count() = 0 then
            lines.push("Nothing on the list")
            oneLine = "Nothing on the list"
        else
            shown = 0
            for each item in shList
                if shown < 8 then
                    lines.push("- " + item)
                    shown = shown + 1
                end if
            end for
            more = shList.count() - shown
            if more > 0 then lines.push("+ " + more.toStr() + " more")
            oneLine = joinComma(shList)
        end if
    else if k = "planner" then
        head = "PLANNER"
        evs = m.data.calendarEvents
        if evs = invalid then evs = []
        if evs.count() = 0 then
            lines.push("No upcoming plans")
            oneLine = "No upcoming plans"
        else
            lastDay = ""
            shown = 0
            for each ev in evs
                if shown >= 8 then exit for
                dayLabel = plannerDayLabel(ev)
                if dayLabel <> lastDay then
                    if lastDay <> "" then
                        ' spacer skipped to save lines
                    end if
                    lines.push(dayLabel)
                    lastDay = dayLabel
                    shown = shown + 1
                    if shown >= 8 then exit for
                end if
                t = plannerTimeLabel(ev)
                title = ""
                if ev.title <> invalid then title = ev.title
                if t <> "" then
                    lines.push("  " + t + " " + title)
                else
                    lines.push("  " + title)
                end if
                shown = shown + 1
            end for
            more = evs.count()
            oneLine = plannerOneLine(evs)
        end if
    else if k = "weather" then
        head = "WEATHER"
        w = m.data.weather
        label = ""
        if w <> invalid and w.label <> invalid then label = w.label
        if label <> "" then head = "WEATHER - " + UCase(label)
        days = m.weatherDays
        if days = invalid then days = []
        if w = invalid or w.lat = invalid or w.lon = invalid then
            lines.push("Set weather location in parent app")
            lines.push("TV page > Weather location")
            oneLine = "Set weather location in parent app"
        else if days.count() = 0 and m.weatherError <> "" then
            lines.push("Weather unavailable")
            lines.push(m.weatherError)
            oneLine = "Weather unavailable"
        else if days.count() = 0 then
            lines.push("Loading forecast...")
            oneLine = "Loading forecast..."
        else
            shown = 0
            for each day in days
                if shown >= 10 then exit for
                lines.push(weatherLine(day, m.data.weather.units))
                shown = shown + 1
            end for
            if days.count() > 0 then oneLine = weatherLine(days[0], m.data.weather.units)
        end if
    else if k = "dinner" then
        head = "MEAL PLAN"
        dn = m.data.dinner
        if dn = invalid or dn.count() = 0 then
            lines.push("No meal plan yet")
            lines.push("Add meals in parent app")
            oneLine = "No meal plan yet"
        else
            shown = 0
            for each item in dn
                if shown >= 7 then exit for
                lines.push(item)
                shown = shown + 1
            end for
            oneLine = dn[0]
        end if
    else if k = "locations" then
        head = "FAMILY LOCATIONS"
        locs = m.data.locations
        if locs = invalid then locs = []
        if locs.count() = 0 then
            lines.push("No phone locations shared yet")
            lines.push("Turn on sharing in the app")
            oneLine = "No locations shared"
        else
            shown = 0
            for each loc in locs
                if shown >= 3 then exit for
                lines.push(loc)
                shown = shown + 1
            end for
            oneLine = locs[0]
        end if
    else if k = "stars" then
        head = "CLARA'S STARS"
        s = starsLine(m.data.claraStars)
        lines.push(s)
        oneLine = s
    else if k = "notes" then
        head = "NOTES"
        if m.data.notes = "" then
            lines.push("No notes")
            oneLine = "No notes"
        else
            lines.push(m.data.notes)
            oneLine = m.data.notes
        end if
    else if k = "countdown" then
        head = "COUNTDOWN"
        ts = m.data.timers
        if ts = invalid or ts.count() = 0 then
            lines.push("No countdowns yet")
            oneLine = "No countdowns yet"
        else
            shown = 0
            for each t in ts
                if shown < 4 then
                    ln = countdownLine(t)
                    if ln <> "" then
                        lines.push(ln)
                        if oneLine <> "" then oneLine = oneLine + "  |  "
                        oneLine = oneLine + ln
                        shown = shown + 1
                    end if
                end if
            end for
            more = ts.count() - shown
            if more > 0 then lines.push("+ " + more.toStr() + " more")
            if oneLine = "" then oneLine = "No countdowns yet"
        end if
    else if k = "clock" then
        head = "CLOCK"
        s = timeString()
        lines.push(s)
        oneLine = s
    end if

    return { head: head, lines: lines, oneLine: oneLine }
end function

function plannerDayLabel(ev as object) as string
    ds = ""
    if ev.start <> invalid then ds = ev.start
    if Len(ds) >= 10 then
        y = Int(Val(Left(ds,4)))
        mo = Int(Val(Mid(ds,6,2)))
        da = Int(Val(Mid(ds,9,2)))
        months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"]
        mname = ""
        if mo >= 1 and mo <= 12 then mname = months[mo - 1]
        return mname + " " + da.toStr()
    end if
    if ev.when <> invalid then return ev.when
    return "Upcoming"
end function

function plannerTimeLabel(ev as object) as string
    if ev.allDay <> invalid and ev.allDay = true then return "All day"
    ds = ""
    if ev.start <> invalid then ds = ev.start
    if Len(ds) >= 16 then
        hh = Int(Val(Mid(ds,12,2)))
        mm = Mid(ds,15,2)
        ap = "AM"
        h12 = hh
        if hh >= 12 then ap = "PM"
        if hh = 0 then h12 = 12
        if hh > 12 then h12 = hh - 12
        return h12.toStr() + ":" + mm + ap
    end if
    return ""
end function

function plannerOneLine(evs as object) as string
    out = ""
    shown = 0
    for each ev in evs
        if shown >= 2 then exit for
        if out <> "" then out = out + "  |  "
        title = ""
        if ev.title <> invalid then title = ev.title
        out = out + plannerDayLabel(ev) + ": " + title
        shown = shown + 1
    end for
    if evs.count() > shown then out = out + "  |  +" + (evs.count() - shown).toStr() + " more"
    return out
end function

function weatherLine(day as object, units as dynamic) as string
    dl = ""
    if day.date <> invalid then dl = shortDateLabel(day.date)
    hi = ""
    lo = ""
    u = "F"
    if units = "celsius" then u = "C"
    if day.hi <> invalid then hi = Int(day.hi).toStr() + chr(176) + u
    if day.lo <> invalid then lo = Int(day.lo).toStr() + chr(176)
    temp = hi
    if lo <> "" then temp = hi + "/" + lo
    summ = ""
    if day.summary <> invalid then summ = day.summary
    p = ""
    if day.precip <> invalid and Int(day.precip) > 0 then p = " " + Int(day.precip).toStr() + "% rain"
    out = dl + ": " + temp
    if summ <> "" then out = out + " " + summ
    out = out + p
    return out
end function

function shortDateLabel(ds as dynamic) as string
    if type(ds) <> "String" or Len(ds) < 10 then return ""
    y = Int(Val(Left(ds,4)))
    mo = Int(Val(Mid(ds,6,2)))
    da = Int(Val(Mid(ds,9,2)))
    months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"]
    mname = ""
    if mo >= 1 and mo <= 12 then mname = months[mo - 1]
    return mname + " " + da.toStr()
end function

sub maybeFetchWeather()
    w = invalid
    if m.data <> invalid then w = m.data.weather
    if w = invalid or w.lat = invalid or w.lon = invalid then return
    key = w.lat.toStr() + "," + w.lon.toStr() + "," + "" + w.units
    nowSec = CreateObject("roDateTime").AsSeconds()
    if key = m.weatherKey and (nowSec - m.weatherFetchedAt) < 1800 and (m.weatherDays <> invalid and m.weatherDays.count() > 0) then return
    m.weatherKey = key
    m.weatherFetchedAt = nowSec
    m.weatherTask.lat = w.lat
    m.weatherTask.lon = w.lon
    m.weatherTask.units = w.units
    if w.label <> invalid then
        m.weatherTask.label = w.label
    else
        m.weatherTask.label = ""
    end if
    m.weatherTask.control = "RUN"
end sub

sub onWeatherResult()
    r = m.weatherTask.result
    if r = invalid then return
    if r.ok = true and r.days <> invalid then
        m.weatherDays = r.days
        m.weatherError = ""
    else
        m.weatherError = ""
        if r.error <> invalid then m.weatherError = r.error
    end if
    render()
end sub

' ---------- 10 x 7 grid layout helpers ----------

function gridId(v as dynamic) as string
    if type(v) <> "String" then return ""
    k = LCase(v)
    if k = "calendar" or k = "planner" or k = "chores" or k = "shopping" or k = "todo" or k = "stars" or k = "notes" or k = "clock" or k = "countdown" or k = "weather" or k = "dinner" or k = "locations" then return k
    return ""
end function

function gridSize(k as string) as object
    if k = "calendar" then return [5, 4]
    if k = "planner" then return [5, 5]
    if k = "chores" then return [5, 4]
    if k = "weather" then return [4, 3]
    if k = "clock" then return [3, 2]
    if k = "stars" then return [2, 2]
    if k = "shopping" then return [3, 3]
    if k = "todo" then return [3, 3]
    if k = "countdown" then return [3, 3]
    if k = "dinner" then return [4, 4]
    if k = "locations" then return [5, 4]
    if k = "notes" then return [2, 3]
    return [2, 2]
end function

function clampInt(v as dynamic, lo as integer, hi as integer) as integer
    n = Int(numOr(v, lo))
    if n < lo then n = lo
    if n > hi then n = hi
    return n
end function

' Whitelist + clamp layout entries into the 10 x 7 grid. Order is kept
' (= draw order, later entries on top); overlapping entries are fine.
function sanitizeLayout(raw as dynamic) as object
    out = []
    if type(raw) <> "roArray" then return out
    seen = {}
    for each r in raw
        if out.count() >= GRID_MAX_ITEMS then exit for
        if type(r) = "roAssociativeArray" then
            k = ""
            if r.widget <> invalid then
                k = gridId(r.widget)
            else if r.id <> invalid then
                k = gridId(r.id)
            else if r.type <> invalid then
                k = gridId(r.type)
            end if
            if k <> "" and not seen.DoesExist(k) then
                col = clampInt(r.col, 0, GRID_COLS - 1)
                row = clampInt(r.row, 0, GRID_ROWS - 1)
                w = clampInt(r.w, 1, GRID_COLS - col)
                h = clampInt(r.h, 1, GRID_ROWS - row)
                seen[k] = true
                out.push({ widget: k, col: col, row: row, w: w, h: h })
            end if
        end if
    end for
    return out
end function

function rectHit(a as object, b as object) as boolean
    if a.col >= b.col + b.w then return false
    if b.col >= a.col + a.w then return false
    if a.row >= b.row + b.h then return false
    if b.row >= a.row + a.h then return false
    return true
end function

function layoutHasHit(layout as object, cand as object) as boolean
    for each e in layout
        if rectHit(cand, e) then return true
    end for
    return false
end function

' Default packed layout for pages without one (legacy fallback).
function packLayout(widgets as dynamic, ensureClock as boolean) as object
    out = []
    ids = []
    seen = {}
    if type(widgets) = "roArray" then
        for each w in widgets
            k = gridId(w)
            if k <> "" and not seen.DoesExist(k) and ids.count() < GRID_MAX_ITEMS then
                seen[k] = true
                ids.push(k)
            end if
        end for
    end if
    if ensureClock and not seen.DoesExist("clock") then ids.push("clock")
    for each k in ids
        sz = gridSize(k)
        spot = firstFit(out, sz[0], sz[1])
        out.push({ widget: k, col: spot.col, row: spot.row, w: sz[0], h: sz[1] })
    end for
    return out
end function

function firstFit(layout as object, w as integer, h as integer) as object
    for row = 0 to GRID_ROWS - h
        for col = 0 to GRID_COLS - w
            cand = { col: col, row: row, w: w, h: h }
            if not layoutHasHit(layout, cand) then return { col: col, row: row }
        end for
    end for
    return { col: 0, row: 0 }
end function

function layoutWidgets(layout as object) as object
    out = []
    for each e in layout
        out.push(e.widget)
    end for
    return out
end function

function layoutForPage(page as dynamic) as object
    if page = invalid then return []
    if page.layout <> invalid then return sanitizeLayout(page.layout)
    ensureClock = false
    if page.id <> invalid and page.id = "main" then ensureClock = true
    return packLayout(page.widgets, ensureClock)
end function

function footerText(prefix as string, nightOn as boolean) as string
    parts = []
    if prefix <> "" then parts.push(prefix)
    if m.usingDemo then
        parts.push("demo data - set DATA_URL in HubScene.brs")
    else if m.offline then
        parts.push("offline - showing last data, retrying")
    else if m.lastGood <> "" then
        parts.push("updated " + m.lastGood)
    else
        parts.push("connecting...")
    end if
    if nightOn then parts.push("night dim")
    s = "Family Hub"
    for each p in parts
        s = s + "  |  " + p
    end for
    return s
end function

' ---------- helpers ----------

function isNightTime(hour as integer) as boolean
    nd = m.data.nightDim
    if nd = invalid then return false
    if nd.enabled <> true then return false
    sh = nd.startHour
    eh = nd.endHour
    if sh = eh then return false
    if sh > eh then
        return (hour >= sh) or (hour < eh)
    end if
    return (hour >= sh) and (hour < eh)
end function

function starsLine(n as integer) as string
    w = "stars"
    if n = 1 then w = "star"
    return n.toStr() + " " + w
end function

function countdownLine(t as object) as string
    if t = invalid then return ""
    title = ""
    if type(t.title) = "String" then title = t.title
    if title = "" then return ""
    rem = countdownRemaining(t.targetAt)
    if rem = "" then return title
    return title + " - " + rem
end function

function countdownRemaining(targetAt as dynamic) as string
    if type(targetAt) <> "String" or targetAt = "" then return ""
    dt = CreateObject("roDateTime")
    if not dt.FromISO8601String(targetAt) then return ""
    now = CreateObject("roDateTime")
    diff = dt.asSeconds() - now.asSeconds()
    if diff <= 0 then return "Now!"
    if diff < 60 then return "under 1m"
    days = Int(diff / 86400)
    hours = Int((diff - days * 86400) / 3600)
    mins = Int((diff - days * 86400 - hours * 3600) / 60)
    s = ""
    if days > 0 then s = days.toStr() + "d "
    if days > 0 or hours > 0 then s = s + hours.toStr() + "h "
    s = s + mins.toStr() + "m"
    return s
end function

function timeString() as string
    now = CreateObject("roDateTime")
    now.toLocalTime()
    return formatTime12(now.getHours(), now.getMinutes())
end function

function formatTime12(hour as integer, minute as integer) as string
    ap = "AM"
    h = hour
    if h >= 12 then ap = "PM"
    h = h mod 12
    if h = 0 then h = 12
    mins = minute.toStr()
    if minute < 10 then mins = "0" + mins
    return h.toStr() + ":" + mins + " " + ap
end function

function joinSep(items as object, sep as string) as string
    s = ""
    if items = invalid then return s
    for each i in items
        if s <> "" then s = s + sep
        s = s + i
    end for
    return s
end function

function joinComma(items as object) as string
    return joinSep(items, ", ")
end function

function joinLines(lines as object) as string
    s = ""
    if lines = invalid then return s
    for i = 0 to lines.count() - 1
        if i > 0 then s = s + Chr(10)
        s = s + lines[i]
    end for
    return s
end function

' ---------- normalize JSON from the worker (defensive; worker already whitelists) ----------

function normalizeData(raw as object) as object
    d = demoData()
    d.calendar = []
    d.calendarEvents = []
    d.chores = []
    d.shopping = []
    d.todo = []
    d.dinner = []
    d.locations = []
    d.locationMarkers = []
    d.locationMapUrl = ""
    d.timers = []
    d.photos = []
    d.weather = { label: "", lat: invalid, lon: invalid, units: "fahrenheit" }
    d.notes = ""

    if raw.calendar <> invalid then d.calendar = strList(raw.calendar, 60)
    if raw.calendarEvents <> invalid then d.calendarEvents = sanitizeCalendarEvents(raw.calendarEvents)
    if raw.chores <> invalid then d.chores = strList(raw.chores, 40)
    if raw.shopping <> invalid then d.shopping = strList(raw.shopping, 60)
    if raw.todo <> invalid then
        d.todo = strList(raw.todo, 60)
    else
        d.todo = d.shopping
    end if
    if raw.dinner <> invalid then d.dinner = strList(raw.dinner, 14)
    if raw.locations <> invalid then d.locations = strList(raw.locations, 20)
    if type(raw.locationMapUrl) = "String" then d.locationMapUrl = raw.locationMapUrl
    if raw.timers <> invalid then d.timers = sanitizeTimersRoku(raw.timers)
    if type(raw.notes) = "String" then d.notes = raw.notes
    if type(raw.weather) = "roAssociativeArray" then d.weather = sanitizeWeather(raw.weather)
    if raw.claraStars <> invalid then
        n = numOr(raw.claraStars, 0)
        if n < 0 then n = 0
        d.claraStars = Int(n)
    end if
    if type(raw.currentPage) = "String" and raw.currentPage <> "" then d.currentPage = raw.currentPage
    if type(raw.currentPageId) = "String" and raw.currentPageId <> "" then d.currentPageId = raw.currentPageId
    curId = d.currentPageId
    hasTopLayout = (raw.layout <> invalid and type(raw.layout) = "roArray")
    topLayout = sanitizeLayout(raw.layout)
    if hasTopLayout then
        d.layout = topLayout
        d.widgets = layoutWidgets(topLayout)
    else
        d.layout = []
        if raw.widgets <> invalid then d.widgets = widgetList(raw.widgets)
    end if

    usedRawPages = false
    if type(raw.pages) = "roArray" then
        pages = []
        for each p in raw.pages
            if type(p) = "roAssociativeArray" and pages.count() < 12 then
                pid = strOr(p.id, "page")
                ptype = strOr(p.type, "widgets")
                if ptype <> "widgets" and ptype <> "slideshow" and ptype <> "night" then ptype = "widgets"
                wl = widgetList(p.widgets)
                hasLay = false
                lay = []
                if p.layout <> invalid and type(p.layout) = "roArray" then
                    hasLay = true
                    lay = sanitizeLayout(p.layout)
                else if pid = curId and hasTopLayout then
                    hasLay = true
                    lay = topLayout
                end if
                if not hasLay and ptype <> "slideshow" then
                    hasLay = true
                    lay = packLayout(wl, pid = "main")
                end if
                if hasLay and ptype <> "slideshow" then
                    wl = layoutWidgets(lay)
                end if
                pg = {
                    id: pid,
                    name: strOr(p.name, "Page"),
                    type: ptype,
                    widgets: wl
                }
                if hasLay then pg.layout = lay
                pages.push(pg)
            end if
        end for
        if pages.count() > 0 then
            ' Main page always stays first when present.
            mainIdx = -1
            for i = 0 to pages.count() - 1
                if pages[i].id = "main" then mainIdx = i
            end for
            if mainIdx > 0 then
                ordered = [pages[mainIdx]]
                for i = 0 to pages.count() - 1
                    if i <> mainIdx then ordered.push(pages[i])
                end for
                pages = ordered
            end if
            d.pages = pages
            usedRawPages = true
            ' If the current page was deleted, fall back to the first remaining page.
            foundCur = false
            for each pg in pages
                if pg.id = d.currentPageId then foundCur = true
            end for
            if not foundCur then
                d.currentPageId = pages[0].id
                d.currentPage = pages[0].name
            end if
        end if
    end if

    ' Legacy/short documents with only top-level widgets/layout: apply to the matching default page.
    if not usedRawPages then
        for each pg in d.pages
            if pg.id = curId then
                if hasTopLayout then
                    pg.layout = topLayout
                    pg.widgets = layoutWidgets(topLayout)
                else if raw.widgets <> invalid then
                    pg.widgets = d.widgets
                    pg.layout = invalid
                end if
            end if
        end for
    end if

    if type(raw.photos) = "roArray" then
        ph = []
        for each u in raw.photos
            if type(u) = "String" and isHttpUrl(u) and ph.count() < 60 then ph.push(u)
        end for
        d.photos = ph
    end if

    if type(raw.slideshow) = "roAssociativeArray" then
        if raw.slideshow.enabled <> invalid then d.slideshow.enabled = (raw.slideshow.enabled = true)
        secs = numOr(raw.slideshow.secondsPerPhoto, 8)
        if secs < 2 then secs = 2
        if secs > 3600 then secs = 3600
        d.slideshow.secondsPerPhoto = Int(secs)
    end if

    if type(raw.nightDim) = "roAssociativeArray" then
        nd = raw.nightDim
        if nd.enabled <> invalid then d.nightDim.enabled = (nd.enabled = true)
        if type(nd.start) = "String" and nd.start <> "" then d.nightDim.start = nd.start
        if type(nd.end) = "String" and nd.end <> "" then d.nightDim.end = nd.end
        sh = Int(numOr(nd.startHour, parseHourLabel(nd.start, d.nightDim.startHour)))
        eh = Int(numOr(nd.endHour, parseHourLabel(nd.end, d.nightDim.endHour)))
        if sh < 0 then sh = 0
        if sh > 23 then sh = 23
        if eh < 0 then eh = 0
        if eh > 23 then eh = 23
        d.nightDim.startHour = sh
        d.nightDim.endHour = eh
    end if

    if type(raw.theme) = "roAssociativeArray" then
        t = raw.theme
        d.theme.bg = colorOr(t.bg, d.theme.bg)
        d.theme.bg2 = colorOr(t.bg2, d.theme.bg2)
        d.theme.card = colorOr(t.card, d.theme.card)
        d.theme.ink = colorOr(t.ink, d.theme.ink)
        d.theme.muted = colorOr(t.muted, d.theme.muted)
        d.theme.accent = colorOr(t.accent, d.theme.accent)
        d.theme.chip = colorOr(t.chip, d.theme.chip)
        d.theme.gold = colorOr(t.gold, d.theme.gold)
        img = ""
        if type(t.backgroundImage) = "String" and isHttpUrl(t.backgroundImage) then img = t.backgroundImage
        d.theme.backgroundImage = img
        ov = numOr(t.backgroundOverlay, 0)
        if ov < 0 then ov = 0
        if ov > 0.8 then ov = 0.8
        d.theme.backgroundOverlay = ov
    end if

    return d
end function

function sanitizeCalendarEvents(v as dynamic) as object
    out = []
    if type(v) <> "roArray" then return out
    for each e in v
        if out.count() >= 60 then exit for
        if type(e) = "roAssociativeArray" then
            title = ""
            if type(e.title) = "String" then title = e.title
            start = ""
            if type(e.start) = "String" then start = e.start
            en = ""
            if type(e.end) = "String" then en = e.end
            allDay = false
            if e.allDay = true then allDay = true
            wh = ""
            if type(e.when) = "String" then wh = e.when
            if title <> "" then out.push({ title: Left(title,160), start: Left(start,40), end: Left(en,40), allDay: allDay, when: Left(wh,120) })
        end if
    end for
    return out
end function

function sanitizeWeather(v as dynamic) as object
    w = { label: "", lat: invalid, lon: invalid, units: "fahrenheit" }
    if type(v) <> "roAssociativeArray" then return w
    if type(v.label) = "String" then w.label = Left(v.label, 60)
    if type(v.units) = "String" and LCase(v.units) = "celsius" then w.units = "celsius"
    if v.lat <> invalid then
        lat = numOr(v.lat, invalid)
        if lat <> invalid then
            if lat >= -90 and lat <= 90 then w.lat = lat
        end if
    end if
    if v.lon <> invalid then
        lon = numOr(v.lon, invalid)
        if lon <> invalid then
            if lon >= -180 and lon <= 180 then w.lon = lon
        end if
    end if
    return w
end function

function strList(v as dynamic, maxItems as integer) as object
    out = []
    if type(v) <> "roArray" then return out
    for each x in v
        if type(x) = "String" and x <> "" and out.count() < maxItems then out.push(x)
    end for
    return out
end function

function sanitizeTimersRoku(v as dynamic) as object
    out = []
    if type(v) <> "roArray" then return out
    for each t in v
        if out.count() >= 12 then exit for
        if type(t) = "roAssociativeArray" then
            title = ""
            if type(t.title) = "String" then title = t.title
            targetAt = ""
            if type(t.targetAt) = "String" then targetAt = t.targetAt
            if title <> "" and targetAt <> "" then
                id = ""
                if type(t.id) = "String" then id = t.id
                if id = "" then id = "timer-" + (out.count() + 1).toStr()
                icon = ""
                if type(t.icon) = "String" then icon = t.icon
                out.push({ id: id, title: Left(title, 60), icon: icon, targetAt: Left(targetAt, 80) })
            end if
        end if
    end for
    return out
end function

function widgetList(v as dynamic) as object
    out = []
    if type(v) <> "roArray" then return out
    seen = {}
    for each x in v
        k = gridId(x)
        if k <> "" and not seen.DoesExist(k) and out.count() < GRID_MAX_ITEMS then
            seen[k] = true
            out.push(k)
        end if
    end for
    return out
end function

function strOr(v as dynamic, fallback as string) as string
    if type(v) = "String" and v <> "" then return v
    return fallback
end function

function numOr(v as dynamic, fallback as dynamic) as dynamic
    t = type(v)
    if t = "Integer" or t = "LongInteger" or t = "Float" or t = "Double" or t = "roInt" or t = "roFloat" or t = "roDouble" then
        return v
    end if
    return fallback
end function

' Parse "9:00 PM" / "21:00" / "9 PM" into an hour (0-23).
function parseHourLabel(label as dynamic, fallback as integer) as integer
    if type(label) <> "String" then return fallback
    s = UCase(label)
    if s = "" then return fallback
    digits = ""
    for i = 1 to Len(s)
        ch = Mid(s, i, 1)
        if ch >= "0" and ch <= "9" then
            digits = digits + ch
        else if digits <> "" then
            exit for
        end if
    end for
    if digits = "" then return fallback
    h = Int(Val(digits))
    if Instr(1, s, "PM") > 0 and h < 12 then h = h + 12
    if Instr(1, s, "AM") > 0 and h = 12 then h = 0
    if h < 0 then h = 0
    if h > 23 then h = 23
    return h
end function

function colorOr(v as dynamic, fallback as string) as string
    if type(v) = "String" then
        if Len(v) = 10 and LCase(Left(v, 2)) = "0x" then
            ok = true
            for i = 3 to 10
                ch = UCase(Mid(v, i, 1))
                if Instr(1, "0123456789ABCDEF", ch) = 0 then ok = false
            end for
            if ok then return v
        end if
    end if
    return fallback
end function

function isHttpUrl(u as dynamic) as boolean
    if type(u) <> "String" then return false
    s = LCase(u)
    return (Left(s, 8) = "https://") or (Left(s, 7) = "http://")
end function
