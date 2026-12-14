import assert from "node:assert/strict";
import test from "node:test";
import { createRenderer, h } from "vue";
import { useCamera } from "../src/composables/useCamera.ts";

// Mount the composable so that lifecycle cleanup is exercised without a real camera.
const mountCamera = (t, getUserMedia) => {
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const previousWindow = globalThis.window;
  const events = new Map();
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {
    mediaDevices: { getUserMedia, enumerateDevices: async () => [], addEventListener: (name, callback) => events.set(name, callback), removeEventListener: (name) => events.delete(name) },
  } });
  globalThis.window = { isSecureContext: true };
  const renderer = createRenderer({
    createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
    insert() {}, remove() {}, setText() {}, setElementText() {}, patchProp() {},
    parentNode: () => null, nextSibling: () => null,
  });
  let camera;
  const app = renderer.createApp({ setup() { camera = useCamera(); return () => h("div"); } });
  app.mount({});
  camera.video.value = { srcObject: null, videoWidth: 1280, videoHeight: 720, play: async () => {} };
  t.after(() => {
    app.unmount();
    if (previousNavigator) Object.defineProperty(globalThis, "navigator", previousNavigator);
    else delete globalThis.navigator;
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  });
  return { camera, app, events };
};
const mockStream = () => {
  const events = new Map();
  const track = { stopped: false, stop() { this.stopped = true; }, getSettings: () => ({ deviceId: "camera-1" }), addEventListener: (name, callback) => events.set(name, callback) };
  return { track, events, getTracks: () => [track], getVideoTracks: () => [track] };
};

test("starts video only, releases the selected camera on stop and navigation", async (t) => {
  const streams = [], constraints = [];
  const { camera, app, events } = mountCamera(t, async (input) => { constraints.push(input); const stream = mockStream(); streams.push(stream); return stream; });
  await camera.start();
  assert.equal(camera.active.value, true);
  assert.equal(constraints[0].audio, false);
  assert.equal(camera.width.value, 1280);
  assert.equal(camera.selectedDevice.value, "camera-1");
  camera.stop();
  assert.equal(streams[0].track.stopped, true);
  assert.equal(camera.active.value, false);
  assert.equal(camera.video.value.srcObject, null);
  await camera.start();
  assert.deepEqual(constraints[1].video.deviceId, { exact: "camera-1" });
  app.unmount();
  assert.equal(streams[1].track.stopped, true);
  assert.equal(events.has("devicechange"), false);
});

test("late permission response cannot reactivate a camera after stop or navigation", async (t) => {
  for (const action of ["stop", "unmount"]) {
    await t.test(action, async (t) => {
      let grant;
      const { camera, app } = mountCamera(t, () => new Promise((resolve) => { grant = resolve; }));
      const starting = camera.start();
      assert.equal(camera.connecting.value, true);
      if (action === "stop") camera.stop(); else app.unmount();
      const stream = mockStream();
      grant(stream);
      await starting;
      assert.equal(stream.track.stopped, true);
      assert.equal(camera.active.value, false);
    });
  }
});

test("reports denied access, missing devices and camera disconnection", async (t) => {
  let failure = "NotAllowedError";
  const stream = mockStream();
  const { camera } = mountCamera(t, async () => { if (failure) throw new DOMException("Unavailable", failure); return stream; });
  await camera.start();
  assert.match(camera.error.value, /Нет доступа/);
  assert.equal(camera.connecting.value, false);
  failure = "NotFoundError";
  await camera.start();
  assert.match(camera.error.value, /не найдена/);
  failure = "";
  await camera.start();
  stream.events.get("ended")();
  assert.equal(camera.active.value, false);
  assert.match(camera.error.value, /отключена/);
});

test("explains HTTPS requirement without trying to acquire a camera", async (t) => {
  let called = false;
  const { camera } = mountCamera(t, async () => { called = true; });
  window.isSecureContext = false;
  await camera.start();
  assert.equal(called, false);
  assert.match(camera.error.value, /HTTPS/);
});
