' Fetch 10-day weather forecast from Open-Meteo (no API key).
sub init()
    m.top.functionName = "fetchWeather"
end sub

sub fetchWeather()
    lat = m.top.lat
    lon = m.top.lon
    units = m.top.units
    if units <> "celsius" then units = "fahrenheit"
    label = m.top.label
    result = { ok: false, error: "Missing location", days: [], label: label, units: units }
    if lat = invalid or lon = invalid then
        m.top.result = result
        return
    end if

    tempUnit = "fahrenheit"
    if units = "celsius" then tempUnit = "celsius"
    url = "https://api.open-meteo.com/v1/forecast?latitude=" + lat.toStr() + "&longitude=" + lon.toStr()
    url = url + "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max"
    url = url + "&temperature_unit=" + tempUnit + "&timezone=auto&forecast_days=10"

    request = CreateObject("roUrlTransfer")
    request.setUrl(url)
    request.setCertificatesFile("common:/certs/ca-bundle.crt")
    request.initClientCertificates()
    request.addHeader("Accept", "application/json")
    port = CreateObject("roMessagePort")
    request.setMessagePort(port)

    if not request.AsyncGetToString() then
        result.error = "Could not start request"
        m.top.result = result
        return
    end if

    event = wait(20000, port)
    if event = invalid then
        request.AsyncCancel()
        result.error = "Timed out"
        m.top.result = result
        return
    end if

    if type(event) <> "roUrlEvent" then
        result.error = "Unexpected response"
        m.top.result = result
        return
    end if

    code = event.GetResponseCode()
    body = event.GetString()
    if body = invalid then body = ""
    if code < 200 or code >= 300 or body = "" then
        result.error = "HTTP " + code.toStr()
        m.top.result = result
        return
    end if

    parsed = ParseJson(body)
    if parsed = invalid or parsed.daily = invalid then
        result.error = "Bad weather data"
        m.top.result = result
        return
    end if

    d = parsed.daily
    times = d.time
    if times = invalid then times = []
    tmax = d.temperature_2m_max
    if tmax = invalid then tmax = []
    tmin = d.temperature_2m_min
    if tmin = invalid then tmin = []
    codes = d.weather_code
    if codes = invalid then codes = []
    precip = d.precipitation_probability_max
    if precip = invalid then precip = []

    days = []
    i = 0
    for each t in times
        if i >= 10 then exit for
        day = { date: t, hi: invalid, lo: invalid, code: invalid, precip: invalid, summary: "" }
        if i < tmax.count() then day.hi = tmax[i]
        if i < tmin.count() then day.lo = tmin[i]
        if i < codes.count() then day.code = codes[i]
        if i < precip.count() then day.precip = precip[i]
        day.summary = weatherSummary(day.code)
        days.push(day)
        i = i + 1
    end for

    m.top.result = { ok: true, error: "", days: days, label: label, units: units }
end sub

function weatherSummary(code as dynamic) as string
    if code = invalid then return ""
    c = Int(code)
    if c = 0 then return "Clear"
    if c = 1 then return "Mostly clear"
    if c = 2 then return "Partly cloudy"
    if c = 3 then return "Cloudy"
    if c = 45 or c = 48 then return "Fog"
    if c = 51 or c = 53 or c = 55 then return "Drizzle"
    if c = 56 or c = 57 then return "Freezing drizzle"
    if c = 61 then return "Light rain"
    if c = 63 then return "Rain"
    if c = 65 then return "Heavy rain"
    if c = 66 or c = 67 then return "Freezing rain"
    if c = 71 then return "Light snow"
    if c = 73 then return "Snow"
    if c = 75 then return "Heavy snow"
    if c = 77 then return "Snow grains"
    if c = 80 then return "Rain showers"
    if c = 81 or c = 82 then return "Heavy showers"
    if c = 85 or c = 86 then return "Snow showers"
    if c = 95 then return "Thunderstorm"
    if c = 96 or c = 99 then return "Storm/hail"
    return "Weather"
end function
