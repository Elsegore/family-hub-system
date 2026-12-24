' Family Hub Roku channel starter (BrightScript + SceneGraph).
' Display only: reads layout/theme/chores JSON, renders pages,
' auto-rotates slideshow, dims at night. No dollar values on TV, ever.
' Set DATA_URL in components/HubScene.brs to the Calendar Worker hub
' endpoint: "https://family-calendar.YOURNAME.workers.dev/hub.json".
' Leave DATA_URL blank to show the built-in demo data (demo-data.json
' is a reference copy of the same shape). Nothing secret goes here:
' the worker URL is public display-only data.
sub Main()
    screen = CreateObject("roSGScreen")
    port = CreateObject("roMessagePort")
    screen.setMessagePort(port)
    scene = screen.CreateScene("HubScene")
    screen.show()
    while true
        msg = wait(0, port)
        if type(msg) = "roSGScreenEvent" and msg.isScreenClosed() then return
    end while
end sub
