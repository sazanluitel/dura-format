# Installing Dura Format on Windows

## Install

1. Download **DuraFormat_x64-setup.exe** (always the newest version):
   https://github.com/sazanluitel/dura-format/releases/latest/download/DuraFormat_x64-setup.exe
   and run it.
2. If Windows shows "Windows protected your PC", click **More info**, then **Run anyway**. The warning
   appears because the installer is not code-signed yet.
3. Follow the steps:
   - **Welcome**: click Next.
   - **Choose installation options**: _Only for me_ needs no administrator password. _Anyone who uses
     this computer_ installs to Program Files and asks for one.
   - **Install location**: keep the folder or choose another.
   - **Installing**: wait for it to finish. A Start menu shortcut is added.
   - **Finish**: tick **Create desktop shortcut** if you want one, and **Run Dura Format** to start it.

The app opens as a normal window sized to your screen. Maximize it with the window button if you like.

## Make it your default PDF app

Windows lets only you choose the default app, not the installer. Either way works:

- In Dura Format, click **Set as default** in the notice at the bottom right. Windows Settings opens.
  Set **.pdf** to Dura Format, then return to the app. The notice disappears once the change is made.
- Or right-click any PDF, choose **Open with**, then **Choose another app**. Pick **Dura Format**, tick
  **Always**, and click **OK**.

Double-clicking a PDF now opens it in Dura Format. If Dura Format is already open, the PDF opens in that
window.

## Update

From version 0.2.3 the app updates itself. When a new version is out, it downloads it in the background
and shows **Update to X.Y.Z** at the top right; click it and the app restarts on the new version
(Windows asks for an administrator password only if it was installed for everyone). Settings > **Updates**
turns the automatic check off or on, and **Check now** looks at once.

Running a newer setup file by hand also works: it updates the installed copy without asking whether to
uninstall first, and closes Dura Format if it is open. Your settings, image library and screenshot
shortcut are kept either way.

## Screenshots (Alt+A)

1. Open Dura Format > **Settings** > **Screenshot** and tick **Take screenshots with a shortcut**.
2. Press **Alt+A** in any app. The screen freezes: click a window, or drag over any part.
   Press **F** (or the full screen button) for the whole screen. If the toolbar covers something, drag it
   away by the dots at its left end.
3. Draw on it if you like (box, circle, arrow, pen, highlighter, text, mosaic to hide private parts),
   then press **Enter** to copy it. Paste it anywhere with Ctrl+V; it is also in Windows' Win+V history.
   Use the toolbar to save it as a PNG or open it in Dura Format instead. **Esc** cancels.

A small helper starts with Windows to listen for the shortcut; it has no window and uses very little
memory. Untick the setting to stop it. **WeChat also uses Alt+A**: if WeChat is running, Settings says
the shortcut is taken; click the shortcut and press another, such as Ctrl+Alt+A.

## Uninstall

Settings > Apps > Installed apps > **Dura Format** > Uninstall. This also removes it from Default apps;
Windows then asks which app should open PDFs.

# Installing Dura Format on Linux (Ubuntu, Zorin OS, Linux Mint)

The `.deb` package works on Ubuntu 22.04 or newer and the systems built on it (Zorin OS 17 and 18,
Linux Mint 21 and 22).

## Install

Download **dura-format_amd64.deb** (always the newest version):
https://github.com/sazanluitel/dura-format/releases/latest/download/dura-format_amd64.deb

Open a terminal in the folder with the file and run:

```bash
sudo apt install ./dura-format_amd64.deb
```

`apt` also installs what the app needs. Dura Format then appears in the app menu and in **Open with**
for PDFs and photos.

## Make it your default PDF and photo app

Click **Set as default** in the notice in Dura Format, or **Settings** > **Make Dura Format the default**.
Linux lets the app make the change itself, so nothing else opens.

## Screenshots

1. Open **Settings** > **Screenshot** and tick **Take screenshots with a shortcut** (Alt+A unless you
   choose another).
2. Press the shortcut in any app, select an area, draw on it if you like, and press **Enter** to copy it.

The shortcut is added to your desktop's own keyboard shortcuts (Settings > Keyboard > Custom Shortcuts),
so nothing runs in the background. On Wayland (the default on new Zorin and Ubuntu) the desktop may ask
once whether Dura Format may take screenshots; allow it. On Wayland you drag over what you want;
clicking a window to take it works only on X11.

## Update

From version 0.2.3 the app updates itself: click **Update to X.Y.Z** at the top right when it appears,
enter your password when the system asks, and the app restarts on the new version. Settings > **Updates**
turns the automatic check off or on. Installing a newer `.deb` by hand the same way also works. Your
settings and screenshot shortcut are kept.

## Uninstall

First untick **Settings** > **Screenshot** in Dura Format (this removes its keyboard shortcut), then run:

```bash
sudo apt remove dura-format
```
