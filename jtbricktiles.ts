/**
 * jtBrickTiles extension for MakeCode
 *
 * Runs the commands that Scratch sends to the micro:bit, one line each:
 * "<ID> <command> [arguments...]". Up to MAX_RUNNING commands run at the same time, each in its own
 * fiber, and the others wait. Each one is answered with "<ID> <value>" when it finishes ("<ID> ?<reason>" on an
 * error).
 *
 * Replies can be lost on the way, so Scratch may send a line again with the same ID: a command that is still
 * waiting or running is not started twice, and one that has finished is only answered again. "hi", which starts a
 * connection, forgets the finished ones, since the IDs start over.
 *
 * Characters can be lost too, which could turn a command into another one. A line may therefore carry two
 * check characters: "<ID>*<check> <command> [arguments...]". One that does not match is ignored, and Scratch
 * sends it again. After a line with a check, every line to Scratch has one as well ("<ID>*<check> <value>",
 * "!b*<check> A"), and a line without one is ignored, until "hi" comes without a check.
 *
 * Lines starting with "!" are events:
 *   !s <versions>            this program started (USB only); the same text as the reply of "hi"
 *   !b A | !b B | !b AB      button pressed and released
 *   !g <gesture>             gesture (shake, logoUp, ..., freeFall; 3g, 6g, 8g after "gw <name>")
 *   !t <pin>                 pin P0-P2 touched and released (after "tw <pin>")
 *   !l                       logo touched (V2, after "lw")
 *   !m <text>                message from the user's program
 * Messages are printable ASCII only; Scratch replaces the other characters before sending.
 * While the user's program refuses commands, only "hi", "dn" and "m" run, the other commands are
 * answered with "<ID> ?commands off", and no event but "!s" and "!m" is sent.
 *
 * The sound commands take about 10 KB of the small flash of the micro:bit V1, too much together with
 * "radio". They are built in only when the user's program calls useSounds(); otherwise they are
 * answered with "<ID> ?sound off".
 *
 * MakeCode keeps only the last handler of an event, so a handler here and an "on button pressed"
 * block of the user's program would remove each other. The events are therefore found by polling.
 *
 * Copyright (C) 2026 jtLab, Hokkaido Information University
 */
//% color=#4C97FF icon="\uf1b0" block="jtBrickTiles"
namespace jtBrickTiles {
    export enum Commands {
        //% block="accept"
        //% block.loc.ja="受け付ける"
        Accept,
        //% block="refuse"
        //% block.loc.ja="受け付けない"
        Refuse
    }

    // The protocol version: the number goes up only when the way of talking to Scratch changes. It is not
    // the version of this extension or of jtS3H.
    const PROTOCOL_VERSION = "jtBrickTiles-uart 4"
    // How often the buttons, gestures and touches are looked at (ms).
    const WATCH_INTERVAL = 20
    // How long to wait for more bytes from the USB cable (ms), and how many to keep without a newline.
    const READ_INTERVAL = 5
    const MAX_PENDING = 512
    // The longest message to Scratch (characters).
    const MAX_MESSAGE = 50

    // How many commands may run at the same time. With two, the V1 still runs out of memory (020) after
    // using the radio for a while, so it runs them one by one.
    const MAX_RUNNING = 20
    const MAX_RUNNING_V1 = 1
    // How many replies to keep for lines that are sent again.
    const MAX_ANSWERED = 20
    const MAX_ANSWERED_V1 = 1

    let writeLine: (line: string) => void = null
    let messageHandler: (receivedText: string) => void = null
    // The lines and the messages that wait to be handled.
    let lines: string[] = []
    let running = 0
    // The IDs of the commands that wait or run, and the last replies, the oldest first.
    let unfinished: string[] = []
    let answered: string[] = []
    let messages: string[] = []
    let handlingMessages = false
    let refusing = false
    // Whether the lines carry a check.
    let checking = false
    let soundRunner: (command: string, a: number, b: number) => string = null
    let barHigh = 0
    let barHighTime = 0
    // The turns to send: the next one to give out, and the one that may send now.
    let nextTurn = 0
    let currentTurn = 0
    let scrollInterval = 150
    let touchWatched: number[] = []
    let touchStates = [false, false, false]
    let logoWatched = false
    let gesturesWatched: string[] = []

    // The two check characters of a line: the sum of its characters, and the sum of those sums, each as one
    // of the 94 printable characters after the space.
    function check(line: string): string {
        let a = 0
        let b = 0
        for (let k = 0; k < line.length; k++) {
            a = (a + line.charCodeAt(k)) % 94
            b = (b + a) % 94
        }
        return String.fromCharCode(33 + a) + String.fromCharCode(33 + b)
    }

    // Send one whole line; fibers wait for their turn, so two lines never mix and the order stays.
    function send(line: string) {
        if (checking) {
            // The check comes after the first word: "12*<check> 25", "!l*<check>".
            const space = line.indexOf(" ")
            const end = space < 0 ? line.length : space
            line = line.substr(0, end) + "*" + check(line) + line.substr(end)
        }
        const turn = nextTurn++
        while (turn != currentTurn) basic.pause(1)
        writeLine(line)
        currentTurn++
    }

    function notify(event: string) {
        if (!refusing) send("!" + event)
    }

    // The V1 has 16 KB of RAM, the V2 128 KB.
    function isV1(): boolean {
        return control.ramSize() < 65536
    }

    // The protocol version and the version of the micro:bit, such as "jtBrickTiles-uart 4 V2".
    function hello(): string {
        return PROTOCOL_VERSION + (isV1() ? " V1" : " V2")
    }

    // The pins of MakeCode are numbered 100 + n in every version.
    function digitalPin(n: number): DigitalPin {
        return 100 + n
    }

    function isDigitalPin(n: number): boolean {
        return (n >= 0 && n <= 16) || n == 19 || n == 20
    }

    function analogPin(n: number): AnalogPin {
        return 100 + n
    }

    function isAnalogPin(n: number): boolean {
        return (n >= 0 && n <= 4) || n == 10
    }

    // P3, P4 and P10 also drive the LEDs. On the V2, reading them while the display is on stops the light
    // and sound sensors, or even the whole program, so the display is off during the reading.
    function readAnalog(n: number): number {
        const shared = !isV1() && (n == 3 || n == 4 || n == 10)
        if (shared) led.enable(false)
        const value = pins.analogReadPin(analogPin(n))
        if (shared) led.enable(true)
        return value
    }

    function touchPin(n: number): TouchPin {
        return 100 + n
    }

    function dimension(name: string): Dimension {
        if (name == "y") return Dimension.Y
        if (name == "z") return Dimension.Z
        if (name == "s") return Dimension.Strength
        return Dimension.X
    }

    const GESTURE_NAMES = ["shake", "logoUp", "logoDown", "screenUp", "screenDown", "tiltLeft", "tiltRight",
        "freeFall", "3g", "6g", "8g"]
    // The values of Gesture in the order of GESTURE_NAMES.
    const GESTURE_IDS = hex`0b0102050603040708090a`
    // The first gestures of GESTURE_NAMES can be polled; 3g, 6g and 8g cannot.
    const POLLED_GESTURES = 8

    // An unknown name is taken as shake.
    function gesture(name: string): Gesture {
        return GESTURE_IDS[Math.max(0, GESTURE_NAMES.indexOf(name))]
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

    function flag(value: boolean): string {
        return value ? "1" : "0"
    }

    // The same as input.soundLevel() and input.logoIsPressed(), which only a V2 has. Using those makes MakeCode
    // warn everyone who downloads to a V1, though this program never calls them there.
    //% shim=input::soundLevel
    function soundLevel(): number {
        return 0
    }

    //% shim=input::logoIsPressed
    function logoIsPressed(): boolean {
        return false
    }

    // Commands of the micro:bit V2 only.
    const V2_COMMANDS = ["sl", "lg", "lw"]
    const SOUND_COMMANDS = ["pt", "rt", "rs", "ms", "vo", "tp", "ml", "se", "sp"]

    // Like led.plotBarGraph(), which would also write the value to the USB cable.
    function barGraph(value: number, high: number) {
        if (isNaN(value)) {
            basic.clearScreen()
            return
        }
        value = Math.abs(value)
        // Without "high", the largest value of the last 10 seconds is the top.
        const now = input.runningTime()
        if (high > 0) barHigh = high
        else if (value > barHigh || now - barHighTime > 10000) {
            barHigh = value
            barHighTime = now
        }
        const level = barHigh > 0 ? value * 16 / barHigh : 0
        for (let k = 0; k < 15; k++) {
            const x = k % 3
            const y = 4 - Math.idiv(k, 3)
            if (k > level) {
                led.unplot(2 - x, y)
                led.unplot(2 + x, y)
            } else {
                led.plot(2 - x, y)
                led.plot(2 + x, y)
            }
        }
    }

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
        if (command == "sl") return "" + soundLevel()
        if (command == "lg") return flag(logoIsPressed())
        logoWatched = true
        return ""
    }

    // The sound commands; reached only through useSounds().
    function runSound(command: string, a: number, b: number): string {
        if (command == "pt") { music.playTone(a, b); return "" }
        if (command == "rt") { music.ringTone(a); return "" }
        if (command == "rs") { music.rest(a); return "" }
        if (command == "ms") { music.stopAllSounds(); return "" }
        if (command == "vo") { music.setVolume(a); return "" }
        if (command == "tp") { music.setTempo(a); return "" }
        if (command == "ml") {
            // The numbers are the values of Melodies.
            music.startMelody(music.builtInMelody(a >= 0 && a < 20 ? a : 0), MelodyOptions.Once)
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
        if (command == "hi") return hello()
        if (command == "dn") return control.deviceName()
        // message: answered at once, without waiting for the user's program
        if (command == "m") {
            if (messageHandler) {
                messages.push(rest)
                if (!handlingMessages) {
                    handlingMessages = true
                    control.inBackground(handleMessages)
                }
            }
            return ""
        }
        if (refusing) return "?commands off"
        if (V2_COMMANDS.indexOf(command) >= 0) return isV1() ? "?V2 only" : runV2(command, a)
        if (SOUND_COMMANDS.indexOf(command) >= 0) return soundRunner ? soundRunner(command, a, b) : "?sound off"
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
        if (command == "bg") { barGraph(a, b); return "" }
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
        if (command == "tc") return a < 0 || a > 2 ? "?bad pin" : flag(input.pinIsPressed(touchPin(a)))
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
            if (command == "ad") return "" + readAnalog(a)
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
                const logo = logoIsPressed()
                const touched = logo && !lastLogo
                lastLogo = logo
                if (touched) notify("l")
            }
            basic.pause(WATCH_INTERVAL)
        }
    }

    // Give the messages to the user's program one by one, in the order they came.
    function handleMessages() {
        while (messages.length > 0) messageHandler(messages.shift())
        handlingMessages = false
    }

    function runLines() {
        while (lines.length > 0) handle(lines.shift())
        running--
    }

    // Run one line, "<ID> <command> [arguments...]", and return the reply.
    function answer(line: string): string {
        const parts = line.split(" ")
        const args = parts.slice(2)
        return parts[0] + " " + run(parts[1], args, args.join(" "))
    }

    // Run one received line and send the reply, or only send it again.
    function handle(line: string) {
        const id = line.substr(0, line.indexOf(" "))
        if (line.substr(id.length + 1) == "hi") answered = []
        let reply = findReply(id)
        if (!reply) {
            reply = answer(line)
            answered.push(reply)
            if (answered.length > (isV1() ? MAX_ANSWERED_V1 : MAX_ANSWERED)) answered.shift()
        }
        unfinished.removeElement(id)
        send(reply)
    }

    // The reply that was sent for this ID, or null.
    function findReply(id: string): string {
        for (let k = 0; k < answered.length; k++) {
            if (answered[k].indexOf(id + " ") == 0) return answered[k]
        }
        return null
    }

    /**
     * Start with another way to send a line, such as Bluetooth. Only the first start counts.
     * @param writer sends one line and adds the newline
     */
    export function startWith(writer: (line: string) => void): void {
        if (writeLine) return
        writeLine = writer
    }

    /**
     * Send the events of the buttons, gestures, touches and the logo. Call this once, after startWith(). A program
     * for the micro:bit V1 with Bluetooth has no room for it; Scratch asks for the state ("st") there instead.
     */
    export function startEvents(): void {
        control.inBackground(watchInputs)
    }

    /**
     * Handle one line from Scratch, without the newline.
     */
    export function receive(line: string): void {
        if (!writeLine) return
        const space = line.indexOf(" ")
        if (space <= 0) return
        let id = line.substr(0, space)
        const star = id.indexOf("*")
        if (star > 0) {
            // Without the check, the line reads "<ID> <command> [arguments...]".
            line = id.substr(0, star) + line.substr(space)
            if (check(line) != id.substr(star + 1)) return
            id = id.substr(0, star)
            checking = true
        } else if (checking) {
            // A damaged line may have lost its "*".
            if (line.substr(space + 1) != "hi") return
            checking = false
        }
        // Sent again while the command waits or runs: the reply comes when it finishes.
        if (unfinished.indexOf(id) >= 0) return
        unfinished.push(id)
        lines.push(line)
        if (running < (isV1() ? MAX_RUNNING_V1 : MAX_RUNNING)) {
            running++
            control.inBackground(runLines)
        }
    }

    /**
     * Handle one line from Scratch at once, and send the reply before returning. A program for the micro:bit V1
     * with Bluetooth uses this instead of receive(): it has no memory for another fiber or for keeping the
     * replies (020). The line must have no check, and must not be sent again.
     */
    export function receiveNow(line: string): void {
        if (writeLine && line.indexOf(" ") > 0) send(answer(line))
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
    //% blockId=jtbricktiles_start_usb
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
        startEvents()
        control.inBackground(readSerial)
        // After a reset, Scratch has to ask for the events of the pins, the logo and the gestures again.
        send("!s " + hello())
    }

    /**
     * Send a message to Scratch. Use letters, digits and symbols of ASCII, up to 50 characters.
     * @param text the message, eg: "hello"
     */
    //% blockId=jtbricktiles_send_message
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
     * Do something when a message comes from Scratch. Messages in a row are handled one by one.
     */
    //% blockId=jtbricktiles_on_message
    //% block="on message $receivedText from Scratch"
    //% block.loc.ja="Scratchからメッセージを受け取ったとき $receivedText"
    //% jsdoc.loc.ja="Scratchからメッセージが届いたときに、中のブロックを実行します。続けて届いたときは、1つずつ順番に実行します。"
    //% draggableParameters="reporter"
    //% weight=80
    export function onMessage(handler: (receivedText: string) => void): void {
        messageHandler = handler
    }

    /**
     * Let Scratch play sounds. Put this in "on start". Without it, a program for the micro:bit V1 has more room.
     */
    //% blockId=jtbricktiles_use_sounds
    //% block="let Scratch play sounds"
    //% block.loc.ja="Scratchから音を鳴らせるようにする"
    //% jsdoc.loc.ja="Scratchの音のブロックを使えるようにします。「最初だけ」の中に置きます。V1では、置かないほうが大きなプログラムを作れます。"
    //% weight=60
    export function useSounds(): void {
        soundRunner = runSound
    }

    /**
     * Accept or refuse the commands from Scratch. While they are refused, only messages are exchanged.
     */
    //% blockId=jtbricktiles_set_commands
    //% block="$mode commands from Scratch"
    //% block.loc.ja="Scratchからの命令を $mode"
    //% jsdoc.loc.ja="Scratchからの命令を受け付けるかを切り替えます。受け付けない間は、メッセージだけをやりとりします。"
    //% weight=70
    export function setCommands(mode: Commands): void {
        refusing = mode == Commands.Refuse
    }
}
