if (typeof window !== "undefined") {
  const originalFetch = window.fetch;
  window.fetch = async (input, init) => {
    if (input instanceof Request) {
      input.headers.set("ngrok-skip-browser-warning", "true");
      return originalFetch(input, init);
    } else {
      const newInit = { ...(init || {}) };
      newInit.headers = {
        ...(newInit.headers || {}),
        "ngrok-skip-browser-warning": "true"
      };
      return originalFetch(input, newInit);
    }
  };
}
