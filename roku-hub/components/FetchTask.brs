' Background fetch for the hub JSON. Runs on the Task node thread so the
' render thread never blocks on the network. Async transfer + wait gives us
' a timeout and the HTTP status code.
sub init()
    m.top.functionName = "fetchData"
end sub

sub fetchData()
    url = m.top.url
    result = { ok: false, status: 0, body: "", error: "No URL" }
    if url = "" then
        m.top.result = result
        return
    end if

    request = CreateObject("roUrlTransfer")
    request.setUrl(url)
    request.setCertificatesFile("common:/certs/ca-bundle.crt")
    request.initClientCertificates()
    request.addHeader("Accept", "application/json")
    request.addHeader("Cache-Control", "no-cache")
    port = CreateObject("roMessagePort")
    request.setMessagePort(port)

    if not request.AsyncGetToString() then
        result = { ok: false, status: 0, body: "", error: "Could not start request" }
        m.top.result = result
        return
    end if

    event = wait(20000, port)
    if event = invalid then
        request.AsyncCancel()
        result = { ok: false, status: 0, body: "", error: "Timed out" }
        m.top.result = result
        return
    end if

    if type(event) = "roUrlEvent" then
        code = event.GetResponseCode()
        body = event.GetString()
        if body = invalid then body = ""
        if code >= 200 and code < 300 and body <> "" then
            result = { ok: true, status: code, body: body, error: "" }
        else if code = 0 then
            result = { ok: false, status: 0, body: "", error: "No connection" }
        else
            result = { ok: false, status: code, body: "", error: "HTTP " + code.toStr() }
        end if
    else
        result = { ok: false, status: 0, body: "", error: "Unexpected response" }
    end if
    m.top.result = result
end sub
