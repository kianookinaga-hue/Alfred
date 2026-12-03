/* ==========================================
   ALFRED // CONVERSATIONAL INTELLIGENCE
   BUILD 52
========================================== */

export class AlfredConversation {

  constructor() {
    this.key = null;
    this.controller = null;
    this.isThinking = false;
  }

  authenticate() {

    if (this.key) return true;

    const key = window.prompt(
      "Alfred // Enter your private access key"
    );

    if (!key?.trim()) return false;

    this.key = key.trim();

    return true;
  }

  async ask(message) {

    if (this.isThinking) {
      throw new Error("Alfred is already processing");
    }

    if (!this.authenticate()) {
      throw new Error("Authentication cancelled");
    }

    this.isThinking = true;
    this.controller = new AbortController();

    const timeout = setTimeout(() => {
      this.controller?.abort();
    }, 60000);

    try {

      const response = await fetch("/api/chat", {
        method: "POST",

        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${this.key}`
        },

        body: JSON.stringify({
          message
        }),

        signal: this.controller.signal,
        cache: "no-store"
      });

      if (response.status === 401) {

        this.key = null;

        throw new Error(
          "Invalid Alfred access key"
        );
      }

      const data = await response.json();

      if (!response.ok) {

        throw new Error(
          data.error || "Intelligence unavailable"
        );
      }

      if (
        typeof data.response !== "string" ||
        !data.response.trim()
      ) {

        throw new Error(
          "Alfred returned an empty response"
        );
      }

      return data.response.trim();

    } catch (error) {

      if (error.name === "AbortError") {
        throw new Error(
          "Conversation cancelled or timed out"
        );
      }

      throw error;

    } finally {

      clearTimeout(timeout);

      this.isThinking = false;
      this.controller = null;
    }
  }

  stop() {
    this.controller?.abort();
  }

  disconnect() {
    this.stop();
    this.key = null;
  }
}
