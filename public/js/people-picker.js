/**
 * Choose who a render request goes to: search people by name or email, or type a full company
 * address to invite someone who hasn't signed in yet. Each person gets a level (view, comment,
 * edit). Used by the request form and the read view.
 *
 *   mountPeoplePicker(el, { people, domain: "corehome.com", canEdit, onChange(list) });
 */

const LEVELS = [
  ["edit", "Can edit"],
  ["comment", "Can comment"],
  ["view", "Can view"],
];

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  node.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

/** A full address at the company domain, lowercased; null otherwise. */
export function companyEmail(value, domain) {
  const v = String(value ?? "").trim().toLowerCase();
  return /^[^\s@<>()",;:]+@[a-z0-9.-]+$/.test(v) && v.endsWith(`@${domain}`) ? v : null;
}

export function mountPeoplePicker(container, { people = [], domain = "corehome.com", canEdit = true, onChange }) {
  let list = people.map((p) => ({ ...p }));
  const status = h("p", { class: "visually-hidden", role: "status", "aria-live": "polite" });
  const chips = h("ul", { class: "pp-list", "aria-label": "People this request goes to" });
  const changed = (message) => {
    status.textContent = message;
    onChange?.(list.map(({ email, level }) => ({ email, level })));
    draw();
  };

  const draw = () => {
    chips.replaceChildren(
      ...list.map((p) => {
        const name = p.full_name || p.email;
        const select = h("select", { "aria-label": `Access for ${name}`, disabled: !canEdit }, LEVELS.map(([v, t]) => h("option", { value: v, text: t })));
        select.value = p.level ?? "edit";
        select.addEventListener("change", () => {
          p.level = select.value;
          changed(`${name}: ${select.selectedOptions[0].text.toLowerCase()}`);
        });
        return h(
          "li",
          { class: "pp-person" },
          h(
            "span",
            { class: "pp-person__who" },
            h("strong", { text: name }),
            p.full_name ? h("small", { text: p.email }) : null,
            !p.has_signed_in ? h("small", { class: "pp-invite", text: "Invited by email: hasn't signed in yet" }) : null,
          ),
          select,
          canEdit
            ? h("button", {
                type: "button",
                class: "pp-remove",
                "aria-label": `Remove ${name}`,
                text: "Remove",
                onclick: () => {
                  list = list.filter((x) => x.email !== p.email);
                  changed(`Removed ${name}`);
                },
              })
            : null,
        );
      }),
    );
    if (!list.length) chips.append(h("li", { class: "pp-empty", text: canEdit ? "Nobody yet. Add people by name or email." : "Not sent to anyone by name." }));
  };

  container.replaceChildren();
  container.classList.add("people-picker");
  container.append(chips, status);
  draw();
  if (!canEdit) return { get people() { return list; } };

  const input = h("input", {
    type: "search",
    autocomplete: "off",
    placeholder: `Name or email (@${domain})`,
    "aria-label": "Add a person by name or email",
    "aria-controls": "pp-results",
  });
  const results = h("ul", { class: "pp-results", id: "pp-results", "aria-label": "Matching people" });

  const add = (person) => {
    if (list.some((p) => p.email === person.email)) {
      status.textContent = `${person.full_name || person.email} is already on the list`;
    } else {
      list.push({ level: "edit", ...person });
      changed(`Added ${person.full_name || person.email}`);
    }
    input.value = "";
    results.replaceChildren();
    input.focus();
  };

  let timer;
  const search = async () => {
    const q = input.value.trim();
    if (!q) return results.replaceChildren();
    const res = await fetch(`/api/people?q=${encodeURIComponent(q)}`, { headers: { Accept: "application/json" } }).catch(() => null);
    const { people: found = [] } = res?.ok ? await res.json() : {};
    const typed = companyEmail(q, domain);
    const options = found
      .filter((p) => !list.some((x) => x.email === p.email))
      .map((p) =>
        h("li", {}, h("button", { type: "button", class: "pp-option", onclick: () => add(p) }, h("strong", { text: p.full_name || p.email }), h("small", { text: [p.email, p.department].filter(Boolean).join(" · ") }))),
      );
    if (typed && !found.some((p) => p.email === typed) && !list.some((p) => p.email === typed)) {
      options.push(
        h("li", {}, h("button", { type: "button", class: "pp-option", onclick: () => add({ email: typed, full_name: null, has_signed_in: 0 }) }, h("strong", { text: `Invite ${typed}` }), h("small", { text: "They'll get an email to sign in" }))),
      );
    }
    if (!options.length) {
      options.push(h("li", { class: "pp-empty", text: q.includes("@") && !typed ? `Only @${domain} addresses can be added` : "No one matches. Type their full email to invite them." }));
    }
    results.replaceChildren(...options);
  };
  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(search, 200);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      results.querySelector(".pp-option")?.click();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      results.querySelector(".pp-option")?.focus();
    }
  });
  results.addEventListener("keydown", (e) => {
    const options = [...results.querySelectorAll(".pp-option")];
    const i = options.indexOf(document.activeElement);
    if (e.key === "ArrowDown" && i >= 0) (e.preventDefault(), options[Math.min(i + 1, options.length - 1)].focus());
    if (e.key === "ArrowUp" && i >= 0) (e.preventDefault(), i === 0 ? input.focus() : options[i - 1].focus());
    if (e.key === "Escape") (results.replaceChildren(), input.focus());
  });

  container.append(input, results);
  return { get people() { return list; } };
}
