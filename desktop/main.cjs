const { app, BrowserWindow, dialog, shell } = require("electron");

const serverArgument = process.argv.find((argument) =>
  argument.startsWith("--server-url="),
);
const serverUrlValue =
  process.env.VOID_FLEET_SERVER_URL ??
  serverArgument?.slice("--server-url=".length) ??
  "http://localhost:4000";

let serverUrl;
try {
  serverUrl = new URL(serverUrlValue);
  if (!["http:", "https:"].includes(serverUrl.protocol)) {
    throw new Error("The server URL must use HTTP or HTTPS.");
  }
} catch (error) {
  throw new Error(`Invalid Void Fleet server URL: ${serverUrlValue}`, {
    cause: error,
  });
}

function openExternalHttpUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === "http:" || url.protocol === "https:") {
      void shell.openExternal(url.href);
    }
  } catch {
    return;
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.whenReady().then(async () => {
    const window = new BrowserWindow({
      width: 1440,
      height: 900,
      minWidth: 960,
      minHeight: 640,
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    window.once("ready-to-show", () => window.show());
    window.webContents.setWindowOpenHandler(({ url }) => {
      openExternalHttpUrl(url);
      return { action: "deny" };
    });
    window.webContents.on("will-navigate", (event, url) => {
      if (new URL(url).origin !== serverUrl.origin) event.preventDefault();
    });

    try {
      await window.loadURL(serverUrl.href);
    } catch {
      dialog.showErrorBox(
        "Void Fleet server unavailable",
        `Could not connect to ${serverUrl.origin}.\n\nStart the game server or set VOID_FLEET_SERVER_URL to its address, then launch the desktop app again.`,
      );
      window.close();
    }
  });
}
