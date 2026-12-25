/**
 * jtScratch extension for MakeCode
 *
 * Runs the commands that Scratch sends to the micro:bit, one line each:
 * "<ID> <command> [arguments...]". Each command runs in its own fiber and is answered with
 * "<ID> <value>" when it finishes ("<ID> ?<reason>" on an error). Lines starting with "!" are events:
 *   !b A | !b B | !b AB      button pressed and released
 *   !g <gesture>             gesture (shake, logoUp, ..., freeFall; 3g, 6g, 8g after "gw <name>")
 *   !t <pin>                 pin P0-P2 touched and released (after "tw <pin>")
 *   !l                       logo touched (V2, after "lw")
 *   !m <text>                message from the user's program
 * Messages are printable ASCII only; Scratch replaces the other characters before sending.
 * While the user's program refuses commands, only "hi", "dn" and "m" run, the other commands are
 * answered with "<ID> ?commands off", and no event but "!m" is sent.
 *
 * MakeCode keeps only the last handler of an event, so a handler here and an "on button pressed"
 * block of the user's program would remove each other. The events are therefore found by polling.
 *
 * Copyright (C) 2026 jtLab, Hokkaido Information University
 */
//% color=#4C97FF icon="\uf1e6" block="jtScratch"
namespace jtScratch {
    export enum Commands {
        //% block="accept"
        //% block.loc.ja="受け付ける"
        Accept,
        //% block="refuse"
        //% block.loc.ja="受け付けない"
        Refuse
    }

    const PROGRAM_VERSION = "jtScratch-uart 2"
    // How often the buttons, gestures and touches are looked at (ms).
    const WATCH_INTERVAL = 20
    // How long to wait for more bytes from the USB cable (ms), and how many to keep without a newline.
    const READ_INTERVAL = 5
    const MAX_PENDING = 512
    // The longest message to Scratch (characters).
    const MAX_MESSAGE = 50

    let writeLine: (line: string) => void = null
    let messageHandler: (receivedText: string) => void = null
    let refusing = false
    // The turns to send: the next one to give out, and the one that may send now.
    let nextTurn = 0
    let currentTurn = 0
    let scrollInterval = 150
    let touchWatched: number[] = []
    let touchStates = [false, false, false]
    let logoWatched = false
    let gesturesWatched: string[] = []

    // Send one whole line; fibers wait for their turn, so two lines never mix and the order stays.
    function send(line: string) {
        const turn = nextTurn++
        while (turn != currentTurn) basic.pause(1)
        writeLine(line)
        currentTurn++
    }

    function notify(event: string) {
        if (!refusing) send("!" + event)
    }

    function digitalPin(n: number): DigitalPin {
        switch (n) {
            case 0: return DigitalPin.P0
            case 1: return DigitalPin.P1
            case 2: return DigitalPin.P2
            case 3: return DigitalPin.P3
            case 4: return DigitalPin.P4
            case 5: return DigitalPin.P5
            case 6: return DigitalPin.P6
            case 7: return DigitalPin.P7
            case 8: return DigitalPin.P8
            case 9: return DigitalPin.P9
            case 10: return DigitalPin.P10
            case 11: return DigitalPin.P11
            case 12: return DigitalPin.P12
            case 13: return DigitalPin.P13
            case 14: return DigitalPin.P14
            case 15: return DigitalPin.P15
            case 16: return DigitalPin.P16
            case 19: return DigitalPin.P19
            default: return DigitalPin.P20
        }
    }

    function isDigitalPin(n: number): boolean {
        return (n >= 0 && n <= 16) || n == 19 || n == 20
    }

    function analogPin(n: number): AnalogPin {
        switch (n) {
            case 0: return AnalogPin.P0
            case 1: return AnalogPin.P1
            case 2: return AnalogPin.P2
            case 3: return AnalogPin.P3
            case 4: return AnalogPin.P4
            default: return AnalogPin.P10
        }
    }

    function isAnalogPin(n: number): boolean {
        return (n >= 0 && n <= 4) || n == 10
    }

    function touchPin(n: number): TouchPin {
        if (n == 1) return TouchPin.P1
        if (n == 2) return TouchPin.P2
        return TouchPin.P0
    }

    function dimension(name: string): Dimension {
        if (name == "y") return Dimension.Y
        if (name == "z") return Dimension.Z
        if (name == "s") return Dimension.Strength
        return Dimension.X
    }

    const GESTURE_NAMES = ["shake", "logoUp", "logoDown", "screenUp", "screenDown", "tiltLeft", "tiltRight",
        "freeFall", "3g", "6g", "8g"]
    // The first gestures of GESTURE_NAMES can be polled; 3g, 6g and 8g cannot.
    const POLLED_GESTURES = 8

    function gesture(name: string): Gesture {
        switch (GESTURE_NAMES.indexOf(name)) {
            case 1: return Gesture.LogoUp
            case 2: return Gesture.LogoDown
            case 3: return Gesture.ScreenUp
            case 4: return Gesture.ScreenDown
            case 5: return Gesture.TiltLeft
            case 6: return Gesture.TiltRight
            case 7: return Gesture.FreeFall
            case 8: return Gesture.ThreeG
            case 9: return Gesture.SixG
            case 10: return Gesture.EightG
            default: return Gesture.Shake
        }
    }

    // Send "!g <name>" when a gesture of 3g, 6g or 8g happens; each one is listened to once.
    // These gestures cannot be polled, so this replaces an "on 3g" block of the user's program.
    function watchHighGesture(name: string) {
        if (gesturesWatched.indexOf(name) >= 0) return
        gesturesWatched.push(name)
        input.onGesture(gesture(name), function () { notify("g " + name) })
    }

    // The index in GESTURE_NAMES of the gesture that can be polled, or -1.
    function currentGesture(): number {
        for (let k = 0; k < POLLED_GESTURES; k++) {
            if (input.isGesture(gesture(GESTURE_NAMES[k]))) return k
        }
        return -1
    }
    function melody(index: number): Melodies {
        switch (index) {
            case 1: return Melodies.Entertainer
            case 2: return Melodies.Prelude
            case 3: return Melodies.Ode
            case 4: return Melodies.Nyan
            case 5: return Melodies.Ringtone
            case 6: return Melodies.Funk
            case 7: return Melodies.Blues
            case 8: return Melodies.Birthday
            case 9: return Melodies.Wedding
            case 10: return Melodies.Funeral
            case 11: return Melodies.Punchline
            case 12: return Melodies.Baddy
            case 13: return Melodies.Chase
            case 14: return Melodies.BaDing
            case 15: return Melodies.Wawawawaa
            case 16: return Melodies.JumpUp
            case 17: return Melodies.JumpDown
            case 18: return Melodies.PowerUp
            case 19: return Melodies.PowerDown
            default: return Melodies.Dadadadum
        }
    }

    function flag(value: boolean): string {
        return value ? "1" : "0"
    }

    // Commands of the micro:bit V2 only.
    const V2_COMMANDS = ["sl", "lg", "lw", "se", "sp"]

    // The state for polling: "<A><B> <index of the gesture in GESTURE_NAMES, or -1> <touch of each pin>",
    // such as "10 3 01" for "st 0 2" while A is pressed, the screen is up and P2 is touched.
    function pollState(args: string[]): string {
        let touches = ""
        for (let k = 0; k < args.length; k++) {
            const pin = parseFloat(args[k])
            if (pin < 0 || pin > 2) return "?bad pin"
            touches += flag(input.pinIsPressed(touchPin(pin)))
        }
        return flag(input.buttonIsPressed(Button.A)) + flag(input.buttonIsPressed(Button.B)) + " " + currentGesture() + " " +
            touches
    }
    function playSound(index: number) {
        switch (index) {
            case 1: soundExpression.happy.playUntilDone(); break
            case 2: soundExpression.hello.playUntilDone(); break
            case 3: soundExpression.mysterious.playUntilDone(); break
            case 4: soundExpression.sad.playUntilDone(); break
            case 5: soundExpression.slide.playUntilDone(); break
            case 6: soundExpression.soaring.playUntilDone(); break
            case 7: soundExpression.spring.playUntilDone(); break
            case 8: soundExpression.twinkle.playUntilDone(); break
            case 9: soundExpression.yawn.playUntilDone(); break
            default: soundExpression.giggle.playUntilDone()
        }
    }

    function runV2(command: string, a: number): string {
        if (command == "sl") return "" + input.soundLevel()
        if (command == "lg") return flag(input.logoIsPressed())
        if (command == "lw") {
            logoWatched = true
            return ""
        }
        if (command == "se") { playSound(a); return "" }
        music.setBuiltInSpeakerEnabled(a != 0)
        return ""
    }

    // Run one command and return its value; a value starting with "?" is an error.
    function run(command: string, args: string[], rest: string): string {
        const a = args.length > 0 ? parseFloat(args[0]) : 0
        const b = args.length > 1 ? parseFloat(args[1]) : 0
        if (command == "hi") return PROGRAM_VERSION
        if (command == "dn") return control.deviceName()
        // message: answered at once, without waiting for the user's program
        if (command == "m") {
            if (messageHandler) control.inBackground(function () { messageHandler(rest) })
            return ""
        }
        if (refusing) return "?commands off"
        if (V2_COMMANDS.indexOf(command) >= 0) return runV2(command, a)
        // display
        if (command == "t") { basic.showString(rest, scrollInterval); return "" }
        if (command == "n") { basic.showNumber(a, scrollInterval); return "" }
        if (command == "i") {
            for (let k = 0; k < 25; k++) {
                if (rest.charAt(k) == "1") led.plot(k % 5, Math.idiv(k, 5))
                else led.unplot(k % 5, Math.idiv(k, 5))
            }
            return ""
        }
        if (command == "c") { basic.clearScreen(); return "" }
        if (command == "si") { scrollInterval = Math.max(0, a); return "" }
        if (command == "p") { led.plot(a, b); return "" }
        if (command == "u") { led.unplot(a, b); return "" }
        if (command == "o") { led.toggle(a, b); return "" }
        if (command == "q") return flag(led.point(a, b))
        if (command == "bg") { led.plotBarGraph(a, b); return "" }
        if (command == "br") { led.setBrightness(a); return "" }
        if (command == "gb") return "" + led.brightness()
        // input
        if (command == "ba") {
            if (rest == "AB") return flag(input.buttonIsPressed(Button.AB))
            return flag(input.buttonIsPressed(rest == "B" ? Button.B : Button.A))
        }
        if (command == "ig") return flag(input.isGesture(gesture(rest)))
        if (command == "ac") return "" + input.acceleration(dimension(rest))
        if (command == "ro") return "" + input.rotation(rest == "r" ? Rotation.Roll : Rotation.Pitch)
        if (command == "ar") {
            if (a == 1) input.setAccelerometerRange(AcceleratorRange.OneG)
            else if (a == 4) input.setAccelerometerRange(AcceleratorRange.FourG)
            else if (a == 8) input.setAccelerometerRange(AcceleratorRange.EightG)
            else input.setAccelerometerRange(AcceleratorRange.TwoG)
            return ""
        }
        if (command == "ll") return "" + input.lightLevel()
        if (command == "tm") return "" + input.temperature()
        if (command == "st") return pollState(args)
        if (command == "gw") {
            if (GESTURE_NAMES.indexOf(rest) < 0) return "?bad gesture"
            // The other gestures are always reported.
            if (GESTURE_NAMES.indexOf(rest) >= POLLED_GESTURES) watchHighGesture(rest)
            return ""
        }
        if (command == "tc") return flag(input.pinIsPressed(touchPin(a)))
        if (command == "tw") {
            if (a < 0 || a > 2) return "?bad pin"
            if (touchWatched.indexOf(a) < 0) {
                touchStates[a] = false
                touchWatched.push(a)
            }
            return ""
        }
        // compass
        if (command == "hd") return "" + input.compassHeading()
        if (command == "mf") return "" + input.magneticForce(dimension(rest))
        if (command == "cc") { input.calibrateCompass(); return "" }
        // music
        if (command == "pt") { music.playTone(a, b); return "" }
        if (command == "rt") { music.ringTone(a); return "" }
        if (command == "rs") { music.rest(a); return "" }
        if (command == "ms") { music.stopAllSounds(); return "" }
        if (command == "vo") { music.setVolume(a); return "" }
        if (command == "tp") { music.setTempo(a); return "" }
        if (command == "ml") {
            music.startMelody(music.builtInMelody(melody(a)), MelodyOptions.Once)
            return ""
        }
        // pins
        if (command == "dw" || command == "dr" || command == "pl") {
            if (!isDigitalPin(a)) return "?bad pin"
            const pin = digitalPin(a)
            if (command == "dw") { pins.digitalWritePin(pin, b ? 1 : 0); return "" }
            if (command == "dr") return "" + pins.digitalReadPin(pin)
            if (b == 1) pins.setPull(pin, PinPullMode.PullUp)
            else if (b == 2) pins.setPull(pin, PinPullMode.PullDown)
            else pins.setPull(pin, PinPullMode.PullNone)
            return ""
        }
        if (command == "aw" || command == "ad" || command == "ap" || command == "sv" || command == "sw") {
            if (!isAnalogPin(a)) return "?bad pin"
            const pin = analogPin(a)
            if (command == "aw") { pins.analogWritePin(pin, b); return "" }
            if (command == "ad") return "" + pins.analogReadPin(pin)
            if (command == "ap") { pins.analogSetPeriod(pin, b); return "" }
            if (command == "sw") { pins.servoSetPulse(pin, b); return "" }
            pins.servoWritePin(pin, b)
            return ""
        }
        return "?unknown command"
    }

    // Look at the inputs again and again and send an event for each change.
    function watchInputs() {
        let pressedA = false
        let pressedB = false
        let pressedBoth = false
        let lastGesture = -1
        let lastLogo = false
        while (true) {
            // Like the blocks of MakeCode, a button counts when it is released, and A and B
            // held together count as AB only.
            const a = input.buttonIsPressed(Button.A)
            const b = input.buttonIsPressed(Button.B)
            if (a && b) pressedBoth = true
            if (a) pressedA = true
            if (b) pressedB = true
            if (!a && !b && (pressedA || pressedB)) {
                const name = pressedBoth ? "AB" : pressedA ? "A" : "B"
                pressedA = pressedB = pressedBoth = false
                notify("b " + name)
            }

            const current = currentGesture()
            if (current != lastGesture) {
                lastGesture = current
                if (current >= 0) notify("g " + GESTURE_NAMES[current])
            }

            for (let k = 0; k < touchWatched.length; k++) {
                const pin = touchWatched[k]
                const touched = input.pinIsPressed(touchPin(pin))
                const released = touchStates[pin] && !touched
                touchStates[pin] = touched
                if (released) notify("t " + pin)
            }

            if (logoWatched) {
                const logo = input.logoIsPressed()
                const touched = logo && !lastLogo
                lastLogo = logo
                if (touched) notify("l")
            }
            basic.pause(WATCH_INTERVAL)
        }
    }

    // Run one received line, "<ID> <command> [arguments...]", and send the reply.
    function handle(line: string) {
        const parts = line.split(" ")
        if (parts.length < 2) return
        const id = parts[0]
        const command = parts[1]
        const args = parts.slice(2)
        const rest = args.join(" ")
        send(id + " " + run(command, args, rest))
    }

    /**
     * Start with another way to send a line, such as Bluetooth. Only the first start counts.
     * @param writer sends one line and adds the newline
     */
    export function startWith(writer: (line: string) => void): void {
        if (writeLine) return
        writeLine = writer
        control.inBackground(watchInputs)
    }

    /**
     * Handle one line from Scratch, without the newline.
     */
    export function receive(line: string): void {
        if (writeLine && line.length > 0) control.inBackground(function () { handle(line) })
    }

    // Read the lines from the USB cable. serial.readUntil() returns everything that has arrived when it
    // wakes up, so lines sent in a row would be joined or cut. The bytes are kept until the newline
    // comes. "on data received" is not used either, since the user's program may have its own.
    function readSerial() {
        let pending = control.createBuffer(0)
        while (true) {
            const data = serial.readBuffer(0)
            if (data.length == 0) {
                basic.pause(READ_INTERVAL)
                continue
            }
            pending = pending.concat(data)
            let start = 0
            for (let k = 0; k < pending.length; k++) {
                if (pending[k] == 10) {
                    receive(pending.slice(start, k - start).toString())
                    start = k + 1
                }
            }
            if (start > 0) pending = pending.slice(start)
            // Without a newline for this long, it is not a line from Scratch.
            if (pending.length > MAX_PENDING) pending = control.createBuffer(0)
        }
    }

    /**
     * Start talking to Scratch over the USB cable. Put this in "on start".
     */
    //% blockId=jtscratch_start_usb
    //% block="start talking to Scratch over USB"
    //% block.loc.ja="USBでScratchとの通信を始める"
    //% jsdoc.loc.ja="USBケーブルでScratchとの通信を始めます。「最初だけ」の中に置きます。"
    //% weight=100
    export function startUsb(): void {
        if (writeLine) return
        serial.redirectToUSB()
        serial.setRxBufferSize(254)
        // serial.writeLine() pads the line with spaces, so send the newline here.
        startWith(function (line: string) { serial.writeString(line + "\n") })
        control.inBackground(readSerial)
    }

    /**
     * Send a message to Scratch. Use letters, digits and symbols of ASCII, up to 50 characters.
     * @param text the message, eg: "hello"
     */
    //% blockId=jtscratch_send_message
    //% block="send message $text to Scratch"
    //% block.loc.ja="Scratchへメッセージ $text を送る"
    //% jsdoc.loc.ja="Scratchへメッセージを送ります。半角の英数字と記号で、50文字まで送れます。"
    //% text.shadow=text
    //% weight=90
    export function sendMessage(text: string): void {
        if (!writeLine) return
        // A line break becomes a space, and any other byte outside printable ASCII becomes "?".
        const bytes = control.createBufferFromUTF8(text.substr(0, MAX_MESSAGE))
        for (let k = 0; k < bytes.length; k++) {
            const c = bytes[k]
            if (c < 32 || c > 126) bytes[k] = c == 10 || c == 13 ? 32 : 63
        }
        send("!m " + bytes.toString())
    }

    /**
     * Do something when a message comes from Scratch.
     */
    //% blockId=jtscratch_on_message
    //% block="on message $receivedText from Scratch"
    //% block.loc.ja="Scratchからメッセージを受け取ったとき $receivedText"
    //% jsdoc.loc.ja="Scratchからメッセージが届いたときに、中のブロックを実行します。"
    //% draggableParameters="reporter"
    //% weight=80
    export function onMessage(handler: (receivedText: string) => void): void {
        messageHandler = handler
    }

    /**
     * Accept or refuse the commands from Scratch. While they are refused, only messages are exchanged.
     */
    //% blockId=jtscratch_set_commands
    //% block="$mode commands from Scratch"
    //% block.loc.ja="Scratchからの命令を $mode"
    //% jsdoc.loc.ja="Scratchからの命令を受け付けるかを切り替えます。受け付けない間は、メッセージだけをやりとりします。"
    //% weight=70
    export function setCommands(mode: Commands): void {
        refusing = mode == Commands.Refuse
    }
}
