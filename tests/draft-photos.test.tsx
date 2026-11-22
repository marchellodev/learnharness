/**
 * Draft photos (components/draft-photos.tsx) and the paperclip's macOS
 * native menu (components/attach-files-button.tsx): Files…/Folder… insert
 * path chips like the popup does, iPhone photos land in the opener's
 * draft tray, and without the addon the in-app popup stays. Same linkedom
 * shims as composer-attach.test.tsx.
 */
import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { parseHTML } from "linkedom";
import { renderToStaticMarkup } from "react-dom/server";
import type { ImageContent } from "@earendil-works/pi-ai";
import { Composer } from "../components/composer.tsx";
import { DraftPhotoTray } from "../components/draft-photos.tsx";
import { validPaths } from "../components/attach-files-button.tsx";
import { restorePathSelection } from "../components/path-input-dom.ts";
import { quoteFilePath } from "../src/core/file-paths.ts";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";

const photo: ImageContent = { type: "image", mimeType: "image/png", data: "aGVsbG8=" };

describe("draft photo tray", () => {
	it("stays out of the composer layout when empty", () => {
		assert.equal(renderToStaticMarkup(<DraftPhotoTray photos={[]} onRemove={() => {}} onRotate={() => {}} />), "");
	});
	it("previews each photo large enough to check, with enlarge, rotate and remove", () => {
		const { document } = parseHTML(renderToStaticMarkup(<DraftPhotoTray photos={[photo, photo]} onRemove={() => {}} onRotate={() => {}} />));
		assert.equal(document.querySelectorAll("img").length, 2);
		assert.match(document.querySelector("img")?.getAttribute("class") ?? "", /max-h-48/);
		assert.equal(document.querySelector("img")?.getAttribute("src"), "data:image/png;base64,aGVsbG8=");
		for (const action of ["Enlarge", "Rotate", "Remove"]) {
			assert.ok(document.querySelector(`button[aria-label="${action} Photo 1"]`), action);
			assert.ok(document.querySelector(`button[aria-label="${action} Photo 2"]`), action);
		}
	});
	it("disables rotate and remove while a submission is being prepared", () => {
		const { document } = parseHTML(renderToStaticMarkup(<DraftPhotoTray photos={[photo]} disabled onRemove={() => {}} onRotate={() => {}} />));
		assert.ok(document.querySelector('button[aria-label="Rotate Photo 1"]')?.hasAttribute("disabled"));
		assert.ok(document.querySelector('button[aria-label="Remove Photo 1"]')?.hasAttribute("disabled"));
	});
	it("announces errors", () => {
		assert.match(renderToStaticMarkup(<DraftPhotoTray photos={[]} error="Could not rotate the photo." onRemove={() => {}} onRotate={() => {}} />), /role="alert"/);
	});
});

type MenuResult = { kind: "none" | "unavailable" } | { kind: "files"; paths: string[] } | { kind: "folder"; path: string };

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => { await cleanup?.(); cleanup = undefined; });

async function fixture({ menu = true, withPhoto = true }: { menu?: boolean; withPhoto?: boolean } = {}) {
	const { window: win, document: doc } = parseHTML("<html><body><div id='root'></div></body></html>");
	let active: Element = doc.body;
	Object.defineProperty(doc, "activeElement", { get: () => active });
	const selection = {
		anchorNode: null as Node | null, anchorOffset: 0, focusNode: null as Node | null, focusOffset: 0,
		setBaseAndExtent(anchorNode: Node, anchorOffset: number, focusNode: Node, focusOffset: number) {
			Object.assign(this, { anchorNode, anchorOffset, focusNode, focusOffset });
		},
	};
	Object.assign(doc, { getSelection: () => selection, oninput: null });
	win.HTMLElement.prototype.focus = function () { active = this; };
	win.HTMLElement.prototype.getBoundingClientRect = () => ({ x: 200, y: 600, left: 200, right: 240, top: 600, bottom: 640, width: 40, height: 40, toJSON() {} });
	let value = "readthis";
	let menuResult: MenuResult = { kind: "none" };
	const menuCalls: Array<[number, number]> = [];
	const cameraListeners = new Set<(image: { mimeType: "image/jpeg"; data: string }) => void>();
	const photos: ImageContent[] = [];
	const previous = new Map<string, PropertyDescriptor | undefined>();
	for (const [name, next] of Object.entries({
		React, window: win, document: doc, Node: win.Node, HTMLElement: win.HTMLElement, Element: win.Element,
		Event: win.Event, CustomEvent: win.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true, innerWidth: 1000, innerHeight: 800,
	})) {
		previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
		Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: next });
	}
	Object.defineProperty(win, "lh", {
		configurable: true,
		value: {
			getPathForFile: () => "",
			chooseAttachmentFolder: async () => null,
			...(menu ? {
				attachmentMenu: async (x: number, y: number) => { menuCalls.push([x, y]); return menuResult; },
				onCameraImage: (cb: (image: { mimeType: "image/jpeg"; data: string }) => void) => { cameraListeners.add(cb); return () => cameraListeners.delete(cb); },
			} : {}),
		},
	});
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(doc.getElementById("root")!);
	function draw() {
		root.render(<InteractionLayersProvider><div data-attachment-composer="">
			<Composer busy={false} value={value} onChange={(next) => { value = next; draw(); }} onSend={() => {}} onStop={() => {}} canSend onPhoto={withPhoto ? (image) => { photos.push(image); } : undefined} />
		</div></InteractionLayersProvider>);
	}
	await act(async () => { draw(); });
	cleanup = async () => {
		await act(async () => { root.unmount(); });
		for (const [name, descriptor] of previous) {
			if (descriptor) Object.defineProperty(globalThis, name, descriptor);
			else delete (globalThis as Record<string, unknown>)[name];
		}
	};
	const editor = doc.querySelector<HTMLElement>("[data-file-path-input]")!;
	return {
		doc, photos, menuCalls, cameraListeners,
		get value() { return value; },
		setMenuResult(result: MenuResult) { menuResult = result; },
		caret(offset: number) {
			editor.focus();
			restorePathSelection(editor, { anchor: offset, focus: offset });
			doc.dispatchEvent(new win.Event("selectionchange"));
		},
		async click() { await act(async () => { doc.querySelector<HTMLButtonElement>('[data-testid="attach-files"]')!.click(); }); },
		async camera(data: string) { await act(async () => { for (const listener of cameraListeners) listener({ mimeType: "image/jpeg", data }); }); },
	};
}

describe("paperclip native menu (macOS)", () => {
	it("Files… inserts the picked paths at the caret, skipping unusable ones, without the popup", async () => {
		const f = await fixture();
		f.caret(4);
		const paths = ["/course/week 3.pdf", "/photos/board.jpg"];
		f.setMenuResult({ kind: "files", paths: [...paths, "relative/nope.pdf"] });
		await f.click();
		assert.deepEqual(f.menuCalls, [[200, 596]], "opens just above the paperclip");
		assert.equal(f.doc.querySelector('[role="menu"]'), null);
		assert.equal(f.value, `read ${paths.map(quoteFilePath).join(" ")} this`);
	});

	it("Folder… inserts one directory path", async () => {
		const f = await fixture();
		f.caret(4);
		f.setMenuResult({ kind: "folder", path: "/course/empty folder" });
		await f.click();
		assert.equal(f.value, "read `/course/empty folder/` this");
	});

	it("a dismissed menu leaves the draft alone", async () => {
		const f = await fixture();
		await f.click();
		assert.equal(f.value, "readthis");
		assert.equal(f.doc.querySelector('[role="menu"]'), null);
	});

	it("falls back to the in-app popup when the addon is unavailable", async () => {
		const f = await fixture();
		f.setMenuResult({ kind: "unavailable" });
		await f.click();
		assert.deepEqual(Array.from(f.doc.querySelectorAll('[role="menuitem"]')).map((item) => item.textContent), ["Files", "Folder"]);
	});

	it("keeps the popup where no photo can be taken", async () => {
		const f = await fixture({ withPhoto: false });
		await f.click();
		assert.equal(f.menuCalls.length, 0);
		assert.ok(f.doc.querySelector('[role="menu"]'));
		assert.equal(f.cameraListeners.size, 0);
	});

	it("keeps the popup without the bridge's menu (Windows, Linux)", async () => {
		const f = await fixture({ menu: false });
		await f.click();
		assert.ok(f.doc.querySelector('[role="menu"]'));
	});

	it("routes an iPhone photo to the paperclip that opened the menu, only once it was opened", async () => {
		const f = await fixture();
		await f.camera("AAAA");
		assert.equal(f.photos.length, 0, "a photo nobody asked for is dropped");
		await f.click();
		await f.camera("/9j/");
		assert.deepEqual(f.photos, [{ type: "image", mimeType: "image/jpeg", data: "/9j/" }]);
	});

	it("validPaths applies the drop rule to native picks", () => {
		assert.deepEqual(validPaths(["/a.pdf", "b.pdf", ""]), ["/a.pdf"]);
	});
});
