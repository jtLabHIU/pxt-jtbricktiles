/**
 * jtBrickTiles micro:bit (UART) program for the micro:bit V1
 *
 * Lets the Scratch extension "micro:bit (UART)" use the micro:bit through jtS3H over the Bluetooth UART
 * service. The commands are run by the MakeCode extension pxt-jtbricktiles; this program only carries the lines.
 * With Bluetooth the V1 has very little memory left, so this program sends no events (Scratch asks for the
 * state with "st" instead) and runs the lines one by one with receiveNow(). With receive() it stopped with
 * 020 at the first command.
 *

 * Copyright (C) 2026 jtLab, Hokkaido Information University
 * MIT License (see LICENSE of pxt-jtbricktiles)
 */

// The V1 sends up to 20 bytes at a time over Bluetooth and drops the rest of a longer write;
// each write waits until the piece is received.
jtBrickTiles.startWith(function (line: string) {
    const text = line + serial.NEW_LINE
    for (let k = 0; k < text.length; k += 20) bluetooth.uartWriteString(text.substr(k, 20))
})
bluetooth.startUartService()
bluetooth.onUartDataReceived(serial.delimiters(Delimiters.NewLine), function () {
    jtBrickTiles.receiveNow(bluetooth.uartReadUntil(serial.delimiters(Delimiters.NewLine)))
})
basic.showIcon(IconNames.Diamond)
basic.pause(500)
basic.clearScreen()
