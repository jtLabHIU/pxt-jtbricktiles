// Used only when this project itself is opened in MakeCode: a program to check the commands.
// The button A handler checks that it works together with the events for Scratch.
input.onButtonPressed(Button.A, function () {
    led.toggle(0, 0)
})
jtScratch.startUsb()
