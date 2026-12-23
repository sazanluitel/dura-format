# Dura Format

View PDFs and photos. Sign, annotate, merge, split, compress, protect and convert PDFs; mark up, crop,
compress, resize and convert images; take screenshots with a shortcut. Everything happens on your
computer: files are never uploaded.

## Download

| System                                          | Download (newest version)                                                                                                |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Windows 10 and 11 (64-bit)                      | [DuraFormat_x64-setup.exe](https://github.com/sazanluitel/dura-format/releases/latest/download/DuraFormat_x64-setup.exe) |
| Ubuntu 22.04+, Zorin OS 17/18, Linux Mint 21/22 | [dura-format_amd64.deb](https://github.com/sazanluitel/dura-format/releases/latest/download/dura-format_amd64.deb)       |

All versions and their checksums (`SHA256SUMS`): [Releases](https://github.com/sazanluitel/dura-format/releases).

**Windows:** the installer is not code-signed yet, so Windows may show "Windows protected your PC".
Click **More info**, then **Run anyway**.

**Linux:** in the folder with the file, run `sudo apt install ./dura-format_amd64.deb`.

Step-by-step instructions, default apps and screenshots: [docs/INSTALL.md](docs/INSTALL.md).

## Updates

From version 0.2.3 the app updates itself. When a new version is out it is downloaded in the background,
and an **Update** button appears at the top right; click it to install and restart. Every update is
checked against the project's signing key before it is installed, and your settings are kept. Turn the
automatic check off in Settings > Updates.

## Building from source

Node 22+, then `npm ci` and `npm run dev` for the web app. The desktop app also needs Rust:
`npm run desktop`. Hosting the web app: [docs/DEPLOY.md](docs/DEPLOY.md).
