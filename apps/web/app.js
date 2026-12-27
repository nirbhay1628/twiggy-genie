const $ = (s) => document.querySelector(s);
let token = sessionStorage.getItem("twiggy-token") || "",
  session = crypto.randomUUID(),
  busy = false,
  preview = null,
  orderId = null;
const money = (p) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(p / 100);
function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
const sessionExpiredMessage =
  "Your demo session is no longer available. A redeploy or server restart may reset demo sessions. Create a new demo profile or reconnect a valid token to continue.";
function expireSession() {
  token = "";
  sessionStorage.removeItem("twiggy-token");
  session = crypto.randomUUID();
  preview = null;
  orderId = null;
  $("#setup").hidden = false;
  $("#setup-error").textContent = sessionExpiredMessage;
  $("#city-label").textContent = "Your table";
  $("#mode").textContent = "Reconnect your profile";
  $("#preview").hidden = true;
  $("#tracking").hidden = true;
  $("#options").replaceChildren();
  $("#suggestions").hidden = false;
  showCart({ items: [] });
}
async function api(path, body, method = "POST") {
  const r = await fetch(path, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await r.json();
  if (r.status === 401) {
    expireSession();
    throw Error(sessionExpiredMessage);
  }
  if (!r.ok) throw Error(data.error?.message || `Request failed (${r.status})`);
  return data;
}
function message(text, user = false) {
  const e = el("div", undefined, user ? "user-message" : "genie-message");
  if (user) e.textContent = text;
  else {
    e.append(el("span", "✳", "avatar"));
    const content = el("div");
    content.append(el("b", "Genie"), el("p", text));
    e.append(content);
  }
  $("#conversation").append(e);
  $("#conversation").scrollTop = $("#conversation").scrollHeight;
  return e;
}
function activity(e) {
  const item = el(
    "li",
    `${e.name.replaceAll("_", " ")} · ${e.status}${e.error ? ` — ${e.error.message}` : ""}`,
  );
  $("#activity").prepend(item);
  while ($("#activity").children.length > 40) $("#activity").lastChild.remove();
}
function showCart(c) {
  $("#item-count").textContent = c.items.reduce((n, i) => n + i.quantity, 0);
  if (!c.items.length) {
    $("#cart").replaceChildren(
      el(
        "div",
        "Your cart is empty. Choose a dish to get started.",
        "empty-cart",
      ),
    );
    return;
  }
  const list = el("div", undefined, "cart-items");
  list.append(el("p", c.restaurant.name));
  for (const item of c.items) {
    const row = el("div", undefined, "cart-item");
    row.append(
      el("strong", item.name),
      el(
        "p",
        `${item.quantity} × ${money(item.unit_price)} · ${money(item.line_total)}`,
      ),
    );
    for (const [label, prompt] of [
      ["−", `Set ${item.id} quantity ${Math.max(0, item.quantity - 1)}`],
      ["+", `Set ${item.id} quantity ${item.quantity + 1}`],
      ["Remove", `Remove ${item.id}`],
    ]) {
      const b = el("button", label);
      b.type = "button";
      b.setAttribute("aria-label", `${label} ${item.name}`);
      b.onclick = () => send(prompt);
      row.append(b);
    }
    list.append(row);
  }
  const totals = el("div", undefined, "totals");
  for (const [label, value] of [
    ["Subtotal", money(c.subtotal)],
    ["Delivery", money(c.delivery_fee)],
    ["Taxes", money(c.taxes)],
    ["Total", money(c.total)],
    ["Estimated arrival", `${c.estimated_eta} min`],
  ]) {
    const row = el("div", undefined, label === "Total" ? "grand" : "");
    row.append(el("span", label), el("span", value));
    totals.append(row);
  }
  for (const w of c.warnings) totals.append(el("p", w, "warning"));
  $("#cart").replaceChildren(list, totals);
}
function showOptions(data) {
  $("#options").replaceChildren();
  if (!data.restaurants.length) {
    const notice = el("article", undefined, "dish-card");
    notice.style.gridColumn = "1 / -1";
    notice.append(
      el(
        "h3",
        data.no_results_reason === "CITY_CLOSED"
          ? "Restaurants are closed"
          : "No matching dishes",
      ),
    );
    notice.append(
      el(
        "p",
        data.no_results_reason === "CITY_CLOSED"
          ? `${data.availability.city} catalogue hours: ${data.availability.opening_hours.join(", ")} (Asia/Kolkata). Please try during opening hours.`
          : "No open dishes match your current preferences and saved restrictions.",
      ),
    );
    $("#options").append(notice);
    return;
  }
  for (const r of data.restaurants.slice(0, 4))
    for (const d of r.dishes.slice(0, 2)) {
      const card = el("article", undefined, "dish-card");
      card.append(
        el("span", `${r.cuisine} · ${r.rating} ★`, "eyebrow"),
        el("h3", d.name),
        el("p", r.name),
        el(
          "p",
          `${d.veg_type} ${d.jain_friendly ? "· Jain" : ""} · Spice ${d.spice_level}/5 · ${d.estimated_eta} min`,
        ),
        el("p", `Listed allergens: ${d.allergens.join(", ") || "none"}`),
        el("strong", money(d.price * 100)),
      );
      const button = el("button", "Add to my feast +", "secondary");
      if (!r.orderable) {
        button.disabled = true;
        button.textContent = "Currently closed";
      }
      button.onclick = () => send(`Add ${d.id} quantity 1`);
      card.append(button);
      $("#options").append(card);
    }
}
function showPreview(p) {
  preview = p;
  const node = $("#preview");
  node.hidden = false;
  const box = el("section", undefined, "preview-card");
  box.append(
    el("span", "YOUR CALL, ALWAYS", "eyebrow"),
    el("h3", "One last look."),
    el("p", p.summary.items.map((i) => `${i.quantity} × ${i.name}`).join("\n")),
    el(
      "p",
      `${p.summary.restaurant.name} · ${money(p.summary.total)} total · estimated ${p.summary.estimated_eta} min`,
    ),
    el("p", `Deliver to: ${p.summary.profile.address}`),
    el(
      "p",
      `Confirmation expires ${new Date(p.expires_at).toLocaleTimeString()}. Delivery ${money(p.summary.delivery_fee)} · taxes ${money(p.summary.taxes)}.`,
    ),
  );
  if (p.requires_high_value_approval) {
    const approve = el(
      "button",
      "I approve this total above ₹2,000",
      "secondary",
    );
    approve.onclick = async () => {
      try {
        await api("/api/confirm/high-value", {
          confirmation_id: p.confirmation_id,
          approval: "I approve this total above ₹2,000",
        });
        approve.textContent = "Additional approval recorded ✓";
        approve.disabled = true;
      } catch (e) {
        message(e.message);
      }
    };
    box.append(
      el(
        "p",
        "This order requires an additional approval for its exact total.",
        "warning",
      ),
      approve,
    );
  }
  const yes = el("button", "Confirm this order →", "primary");
  yes.onclick = () => send("confirm");
  box.append(yes);
  node.replaceChildren(box);
}
function showOrder(o) {
  orderId = o.id;
  $("#tracking").hidden = false;
  $("#preview").hidden = true;
  const node = el("section", undefined, "tracking");
  node.append(
    el("span", "FROM THEIR KITCHEN TO YOUR TABLE", "eyebrow"),
    el("h3", o.status.replaceAll("_", " ")),
    el("p", `Order ${o.id}`),
  );
  const list = el("ol");
  for (const h of o.history)
    list.append(
      el(
        "li",
        `${h.status.replaceAll("_", " ")} · ${new Date(h.at).toLocaleTimeString()}`,
      ),
    );
  node.append(list);
  if (["PLACED", "ACCEPTED"].includes(o.status)) {
    const b = el("button", "Cancel order", "secondary");
    b.onclick = () => send(`Cancel order ${o.id}`);
    node.append(b);
  }
  $("#tracking").replaceChildren(node);
}
async function send(text) {
  if (busy) return;
  if (!token) {
    $("#setup").scrollIntoView({ behavior: "smooth" });
    $("#setup-error").textContent =
      "Set up a profile or connect a token first.";
    return;
  }
  busy = true;
  $("#send").disabled = true;
  message(text, true);
  $("#chat-input").value = "";
  $("#suggestions").hidden = true;
  let reply = null;
  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ session_id: session, text }),
    });
    if (!response.ok) {
      const j = await response.json();
      if (response.status === 401) {
        expireSession();
        throw Error(sessionExpiredMessage);
      }
      throw Error(j.error?.message || "Chat unavailable.");
    }
    const reader = response.body.getReader(),
      decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let end;
      while ((end = buffer.indexOf("\n\n")) !== -1) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (!frame.startsWith("data: ")) continue;
        const event = JSON.parse(frame.slice(6));
        if (event.type === "text") {
          if (!reply) reply = message("");
          reply.querySelector("p").textContent += event.text;
        }
        if (event.type === "tool") activity(event);
        if (event.type === "cart") showCart(event.data);
        if (event.type === "options") showOptions(event.data);
        if (event.type === "preview") showPreview(event.data);
        if (event.type === "preview_invalidated") {
          $("#preview").hidden = true;
          preview = null;
        }
        if (event.type === "order") showOrder(event.data);
        if (event.type === "done")
          $("#mode").textContent =
            event.mode === "model"
              ? "Genie connected"
              : "Offline discovery mode";
        if (event.type === "error") {
          if (event.error.code === "UNAUTHORIZED") {
            expireSession();
            throw Error(sessionExpiredMessage);
          }
          throw Error(event.error.message);
        }
      }
    }
  } catch (e) {
    message(e.message);
  } finally {
    busy = false;
    $("#send").disabled = false;
  }
}
async function connect() {
  try {
    const p = await api("/api/profile", undefined, "GET");
    session = crypto.randomUUID();
    preview = null;
    orderId = null;
    $("#preview").hidden = true;
    $("#tracking").hidden = true;
    $("#options").replaceChildren();
    $("#setup-error").textContent = "";
    $("#city-label").textContent = p.city;
    $("#setup").hidden = true;
    sessionStorage.setItem("twiggy-token", token);
    showCart(await api("/api/cart", undefined, "GET"));
    const health = await fetch("/health").then((r) => r.json());
    if (health.clock?.mode === "fixed-demo") {
      $("#clock-banner").hidden = false;
      $("#clock-banner").textContent =
        `Demo clock: ${new Date(health.clock.now).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST. Availability is simulated at this fixed time.`;
    }
    $("#mode").textContent = health.model_configured
      ? "Genie connected"
      : "Offline discovery mode";
  } catch (e) {
    $("#setup-error").textContent = e.message;
    $("#setup").hidden = false;
  }
}
$("#profile-form").onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  try {
    const result = await api("/api/eval/token", {
      diet: f.get("diet"),
      city: f.get("city"),
      allergens: String(f.get("allergens"))
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      budget: Number(f.get("budget")),
    });
    token = result.token;
    await connect();
  } catch (err) {
    $("#setup-error").textContent = err.message;
  }
};
$("#token-form").onsubmit = (e) => {
  e.preventDefault();
  token = new FormData(e.target).get("token");
  connect();
};
$("#profile-toggle").onclick = () => {
  $("#setup").hidden = !$("#setup").hidden;
};
$("#chat-form").onsubmit = (e) => {
  e.preventDefault();
  const text = $("#chat-input").value.trim();
  if (text) send(text);
};
$("#chat-input").onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    $("#chat-form").requestSubmit();
  }
};
document
  .querySelectorAll("[data-prompt]")
  .forEach((b) => (b.onclick = () => send(b.dataset.prompt)));
if (token) connect();
else $("#mode").textContent = "Set up your profile";
setInterval(async () => {
  if (orderId) {
    try {
      const o = await api(`/api/orders/${orderId}`, undefined, "GET");
      showOrder(o);
      if (["DELIVERED", "CANCELLED"].includes(o.status)) orderId = null;
    } catch {}
  }
}, 3000);
