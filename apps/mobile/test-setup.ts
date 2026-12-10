// Vitest setup for React Native / Expo runtime globals expected by native modules in Node/jsdom tests.
const globals = globalThis as Record<string, unknown>;

if (typeof globals.__DEV__ === "undefined") {
  globals.__DEV__ = false;
}

if (typeof globals.expo === "undefined") {
  class EventEmitterStub {
    addListener() {
      return { remove() {} };
    }
  }
  class NativeModuleStub extends EventEmitterStub {}
  class SharedObjectStub extends EventEmitterStub {}
  class SharedRefStub extends SharedObjectStub {}
  globals.expo = {
    EventEmitter: EventEmitterStub,
    NativeModule: NativeModuleStub,
    SharedObject: SharedObjectStub,
    SharedRef: SharedRefStub,
    modules: {},
  };
}
