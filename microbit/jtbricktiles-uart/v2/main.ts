/**
 * jtBrickTiles micro:bit (UART) program for the micro:bit V2
 *
 * Lets the Scratch extension "micro:bit (UART)" use the micro:bit through jtS3H over the Bluetooth UART
 * service. The commands are run by the MakeCode extension pxt-jtbricktiles; this program only carries the lines.
 *
 * Copyright (C) 2026 jtLab, Hokkaido Information University
 * MIT License (see LICENSE of pxt-jtbricktiles)
 */

jtBrickTiles.useSounds()
jtBrickTiles.startWith(function (line: string) { bluetooth.uartWriteLine(line) })
jtBrickTiles.startEvents()
bluetooth.startUartService()
bluetooth.onUartDataReceived(serial.delimiters(Delimiters.NewLine), function () {
    jtBrickTiles.receive(bluetooth.uartReadUntil(serial.delimiters(Delimiters.NewLine)))
})
bluetooth.onBluetoothConnected(function () {
    basic.showIcon(IconNames.Yes)
    basic.pause(300)
    basic.clearScreen()
})
bluetooth.onBluetoothDisconnected(function () {
    basic.showIcon(IconNames.No)
    basic.pause(300)
    basic.clearScreen()
})
// While values were read all the time, all sending stopped every few minutes until the next disconnect. Sending waits
// for the event MICROBIT_UART_S_EVT_TX_EMPTY (3) of MICROBIT_ID_NOTIFY (1023), and the runtime drops events while 10
// of them are queued, so the event was probably lost. Repeating it wakes the sender up; one that is still waiting
// for the confirmation just goes back to waiting. With this, sending did not stop any more.
control.inBackground(function () {
    while (true) {
        basic.pause(500)
        control.raiseEvent(1023, 3)
    }
})
basic.showIcon(IconNames.Diamond)
basic.pause(500)
basic.clearScreen()
