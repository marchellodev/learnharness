"use strict";
/*
 * The macOS attachment menu (electron/native/continuity-camera.mm): the
 * paperclip opens a native context menu — Files… and Folder… (the same
 * path attachments as the in-app popup) plus a nearby iPhone's Take Photo
 * / Scan Documents / Add Sketch. Files and folders are picked here, since
 * a renderer file input would need a fresh user activation after the menu
 * closes; only their paths go back. Photos arrive later, whenever the
 * learner confirms on the phone, and go to the window that opened the menu.
 *
 * Without the addon (not built, or failing to load) the handler answers
 * {kind:"unavailable"} and the renderer keeps its in-app popup.
 */
const path = require("node:path");

const MAX_PICKED = 32;

function loadAddon(app, log) {
	if (process.platform !== "darwin") return null;
	try {
		const dir = app.isPackaged ? process.resourcesPath : path.join(__dirname, "native");
		return require(path.join(dir, "continuity-camera.node"));
	} catch (err) {
		log(`continuity camera unavailable: ${err.message}`);
		return null;
	}
}

function registerAttachmentMenu({ app, ipcMain, dialog, BrowserWindow, trusted, log }) {
	const addon = loadAddon(app, log);
	let opener = null;
	const ready = addon?.init((jpeg) => {
		if (!opener || opener.isDestroyed()) return;
		opener.send("lh:camera-image", { mimeType: "image/jpeg", data: jpeg.toString("base64") });
	});
	if (addon && !ready) log("continuity camera: Chromium view hook unavailable");

	ipcMain.handle("lh:attachment-menu", async (event, request) => {
		if (!trusted(event)) throw new Error("Untrusted desktop request.");
		const win = BrowserWindow.fromWebContents(event.sender);
		const x = Number(request?.x), y = Number(request?.y);
		if (!ready || !win || !Number.isFinite(x) || !Number.isFinite(y)) return { kind: "unavailable" };
		opener = event.sender;
		const zoom = event.sender.getZoomFactor();
		const choice = addon.popup(win.getNativeWindowHandle(), x * zoom, y * zoom, {
			items: [{ id: "files", label: "Files…" }, { id: "folder", label: "Folder…" }],
			hint: "Turn on Bluetooth and Wi-Fi to use your iPhone’s camera",
		});
		if (choice === "files") {
			const picked = await dialog.showOpenDialog(win, { properties: ["openFile", "multiSelections"] });
			if (picked.canceled || !picked.filePaths.length) return { kind: "none" };
			return { kind: "files", paths: picked.filePaths.slice(0, MAX_PICKED) };
		}
		if (choice === "folder") {
			const picked = await dialog.showOpenDialog(win, { properties: ["openDirectory"] });
			if (picked.canceled || !picked.filePaths[0]) return { kind: "none" };
			return { kind: "folder", path: picked.filePaths[0] };
		}
		return { kind: "none" };
	});
}

module.exports = { registerAttachmentMenu };
