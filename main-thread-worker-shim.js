
(function () {
  "use strict";

  class MainThreadWorkerShim {
    constructor(scriptUrl) {
      this.onmessage = null;
      this.onerror = null;
      this._ready = false;
      this._terminated = false;
      this._pendingOutbound = [];
      this._pendingInbound = [];
      this._workerMessageHandler = null;

      this._origPostMessage = window.postMessage;
      this._origOnMessage = window.onmessage;
      this._origImportScripts = window.importScripts;

      this._installPolyfills();

      this._initialize(scriptUrl).catch(error => {
        this._restoreGlobals();
        console.error("Alfred initialization failed:", error);

        if (this.onerror) {
          this.onerror(error);
        }

        this._emit({
          type: "error",
          error: error.message
        });
      });
    }

    _emit(message) {
      if (this._terminated) return;

      if (this.onmessage) {
        this.onmessage({ data: message });
      } else {
        this._pendingOutbound.push(message);
      }
    }

    _installPolyfills() {
      const shim = this;

      window.postMessage = function (message, target, transfer) {
        if (
          typeof target === "string" ||
          (target && !Array.isArray(target))
        ) {
          return shim._origPostMessage.call(
            window,
            message,
            target,
            transfer
          );
        }

        shim._emit(message);
      };

      window.importScripts = function (...urls) {
        for (const url of urls) {
          if (url.includes("onnxruntime-web") && window.ort) {
            continue;
          }

          if (
            url.includes("sentencepiece.js") &&
            window.SentencePieceProcessor
          ) {
            continue;
          }

          const xhr = new XMLHttpRequest();

          xhr.open("GET", url, false);
          xhr.send();

          if (xhr.status < 200 || xhr.status >= 300) {
            throw new Error(
              "Script loading failed: " + url
            );
          }

          (0, eval)(xhr.responseText);
        }
      };
    }

    _loadScript(url) {
      return new Promise((resolve, reject) => {
        const script = document.createElement("script");

        script.src = url;
        script.async = false;

        script.onload = resolve;

        script.onerror = () => {
          script.remove();

          reject(
            new Error("Unable to load: " + url)
          );
        };

        document.head.appendChild(script);
      });
    }

    async _initialize(scriptUrl) {
      const version = "1.18.0";

      const base =
        "https://cdn.jsdelivr.net/npm/onnxruntime-web@" +
        version +
        "/dist/";

      this._emit({
        type: "status",
        status: "Initializing ONNX Runtime...",
        state: "loading"
      });

      if (!window.ort) {
        await this._loadScript(base + "ort.min.js");
      }

      if (
        !window.ort ||
        !window.ort.InferenceSession ||
        !window.ort.Tensor
      ) {
        throw new Error(
          "ONNX Runtime failed to initialize."
        );
      }

      window.ort.env.wasm.wasmPaths = base;
      window.ort.env.wasm.numThreads = 1;
      window.ort.env.wasm.simd = false;
      window.ort.env.wasm.proxy = false;
      window.ort.env.logLevel = "error";

      console.log("ALFRED // ONNX Runtime online");

      if (this._terminated) return;

      await this._loadScript(scriptUrl);

      if (this._terminated) return;

      this._workerMessageHandler = window.onmessage;

      if (
        typeof this._workerMessageHandler !== "function"
      ) {
        throw new Error(
          "Inference worker handler unavailable."
        );
      }

      this._ready = true;

      this._flushPendingOutbound();

      const messages = this._pendingInbound.splice(0);

      for (const message of messages) {
        this.postMessage(message);
      }
    }

    postMessage(message) {
      if (this._terminated) return;

      if (!this._ready) {
        this._pendingInbound.push(message);
        return;
      }

      this._flushPendingOutbound();

      setTimeout(() => {
        if (this._terminated) return;

        Promise.resolve()
          .then(() => {
            return this._workerMessageHandler({
              data: message
            });
          })
          .catch(error => {
            console.error(error);

            this._emit({
              type: "error",
              error: error.message
            });

            if (this.onerror) {
              this.onerror(error);
            }
          });
      }, 0);
    }

    _flushPendingOutbound() {
      if (!this.onmessage) return;

      const pending = this._pendingOutbound.splice(0);

      for (const message of pending) {
        this.onmessage({ data: message });
      }
    }

    terminate() {
      this._terminated = true;
      this._ready = false;

      this._pendingInbound = [];
      this._pendingOutbound = [];

      this._restoreGlobals();
    }

    _restoreGlobals() {
      window.postMessage = this._origPostMessage;
      window.onmessage = this._origOnMessage;

      if (this._origImportScripts === undefined) {
        delete window.importScripts;
      } else {
        window.importScripts = this._origImportScripts;
      }
    }
  }

  window.MainThreadWorkerShim = MainThreadWorkerShim;

})();
