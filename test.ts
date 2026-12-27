// Used only when this project itself is opened in MakeCode: a program to check the commands.
// The button A handler checks that it works together with the events for Scratch.
input.onButtonPressed(Button.A, function () {
    led.toggle(0, 0)
})
jtBrickTiles.useSounds()
jtBrickTiles.startUsb()
// Send each message back. "lines" and "long <character>" check a line break and long messages;
// "refuse" and "accept" switch the commands from Scratch.
jtBrickTiles.onMessage(function (receivedText: string) {
    if (receivedText == "lines") {
        jtBrickTiles.sendMessage("a\nb")
        jtBrickTiles.sendMessage("0123456789012345678901234567890123456789012345678901234567890")
    } else if (receivedText.substr(0, 5) == "long ") {
        let text = ""
        for (let k = 0; k < 60; k++) text += receivedText.substr(5)
        jtBrickTiles.sendMessage(text)
    } else {
        if (receivedText == "refuse") jtBrickTiles.setCommands(jtBrickTiles.Commands.Refuse)
        if (receivedText == "accept") jtBrickTiles.setCommands(jtBrickTiles.Commands.Accept)
        jtBrickTiles.sendMessage(receivedText)
    }
})
