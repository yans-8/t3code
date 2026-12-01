(() => {
  const profilePath = "/settings/profile/user";
  const billingPath = "/settings/organization/billing/credit-grants";
  const request = new URLSearchParams(location.hash.slice(1));
  const nonce = request.get("t3Grant");
  const port = Number(request.get("port"));
  const email = request.get("email");
  const amount = Number(request.get("amount"));
  if (
    !nonce ||
    !/^[a-f0-9]{48}$/.test(nonce) ||
    !Number.isInteger(port) ||
    port < 1024 ||
    port > 65535 ||
    !email ||
    !(amount > 0)
  )
    return;

  function finish(status, grant) {
    const callback = new URL(`http://127.0.0.1:${port}/${nonce}`);
    callback.searchParams.set("status", status);
    if (grant) {
      callback.searchParams.set("balance", String(grant.balance));
      callback.searchParams.set("expiresOn", grant.expiresOn);
      callback.searchParams.set("startsOn", grant.startsOn);
      callback.searchParams.set("totalUsd", String(grant.totalUsd));
    }
    location.replace(callback);
  }

  function read() {
    if (location.pathname === profilePath) {
      const address = [...document.querySelectorAll("input")].find(
        (input) =>
          input.disabled &&
          input.getClientRects().length &&
          /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.value),
      )?.value;
      if (!address) return false;
      if (address.toLowerCase() !== email.toLowerCase()) {
        finish("sign-in");
      } else {
        location.replace(billingPath + location.hash);
      }
      return true;
    }
    if (location.pathname !== billingPath) return false;
    const table = [...document.querySelectorAll("table")].find(
      (node) =>
        [...node.querySelectorAll("th")].map((cell) => cell.textContent.trim()).join("|") ===
        "Received|State|Balance|Expires",
    );
    if (!table) return false;
    const balances = [...table.querySelectorAll("tbody tr")].flatMap((row) => {
      const [received, state, dollar, expires] = [...row.cells].map((cell) =>
        cell.textContent.trim(),
      );
      const match = /^\$([\d,]+\.\d\d)\s*\/\s*\$([\d,]+\.\d\d)$/.exec(dollar ?? "");
      const start = Date.parse(`${received} UTC`);
      const end = Date.parse(`${expires} UTC`);
      const period = (end - start) / 86_400_000;
      const total = match && Number(match[2].replaceAll(",", ""));
      const isFull = total === amount && period >= 27 && period <= 32;
      const isInitial =
        total === Number(request.get("initialAmount")) &&
        end === Date.parse(request.get("initialExpires") ?? "");
      if (
        !match ||
        !["Available", "Inactive"].includes(state) ||
        !Number.isFinite(period) ||
        period <= 0 ||
        !(end + 86_400_000 > Date.now()) ||
        (!isFull && !isInitial)
      )
        return [];
      return [
        {
          balance: Number(match[1].replaceAll(",", "")),
          expiresOn: new Date(end).toISOString().slice(0, 10),
          startsOn: new Date(start).toISOString().slice(0, 10),
          totalUsd: total,
        },
      ];
    });
    if (balances.length === 1) finish("ok", balances[0]);
    else finish("unavailable");
    return true;
  }

  if (read()) return;
  const observer = new MutationObserver(() => {
    if (read()) observer.disconnect();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
  setTimeout(() => observer.disconnect(), 25_000);
})();
