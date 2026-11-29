# Reading voice command

Voice mode reads the agent's replies aloud with your system voice. To use a different voice, such as a local neural voice like Kokoro, point T3 Code at a text-to-speech program on the host, and it reads replies through that program instead.

## Set it up

1. Put a program on the host machine that follows the [contract](#contract) below.
2. Open **Settings → Voice** and enter the program's path under **Reading voice command**, such as `~/bin/read-aloud`. The path must be absolute (`~/` is allowed). Leave it empty to use the system voice.
3. Press **Preview** next to **Reading voice** to hear a sample through the program.

Choosing the program and reading through it both need a connection that can run tasks on that machine. Voice mode and Read aloud use the command set on the thread's environment; Preview uses the environment whose settings are open.

## Use it

- Replies are sent to the program a few sentences at a time: the first sentence alone so speech starts quickly, then up to about 300 characters at a time. The next part is prepared while the current one plays.
- **Reading speed** in **Settings → Voice** applies to both the program and the system voice.
- If the program fails or prints something that is not audio, the rest of the reply is read with the system voice, and T3 Code says so once.

## Contract

T3 Code runs the program with no arguments and without a shell, from your home folder, and writes the text to its standard input as UTF-8. The environment variable `T3_READING_SPEED` holds the reading speed, such as `1.2` (from `0.5` to `2.5`; `1` is normal); render the audio at that speed.

The program should exit with code 0 and print the base64 of one WAV, MP3, or M4A file. Line breaks in the base64 are fine. It is stopped after 30 seconds or 8 MB of output. Each call receives at most 4,000 characters.

```sh
#!/bin/sh
# Example: macOS's built-in voice, written as M4A.
dir=$(mktemp -d)
say -r "$(echo "175 * ${T3_READING_SPEED:-1}" | bc)" -o "$dir/speech.m4a" --data-format=aac -f -
base64 < "$dir/speech.m4a"
rm -rf "$dir"
```
