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
basic.showIcon(IconNames.Diamond)
basic.pause(500)
basic.clearScreen()
