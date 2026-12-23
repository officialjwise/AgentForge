// Keycloak says how many seconds to wait before it sends another email. This lets the number run, keeps
// "Send the link again" switched off meanwhile, and says when the time is over. Keycloak decides in any
// case: without script the page stays as it was sent.
document.addEventListener("DOMContentLoaded", () => {
  const box = document.querySelector("[data-af-cooldown]");
  if (!box) return;
  const { afCooldown, afMany, afOne, afOver } = box.dataset;
  const end = performance.now() + Number(afCooldown) * 1000;
  const text = box.querySelector(".af-alert-text");

  // A screen reader hears the beginning and the end. The seconds in between are only to be seen.
  const news = document.createElement("p");
  news.className = "af-visually-hidden";
  news.setAttribute("role", "status");
  box.after(news);
  box.removeAttribute("role");
  let quiet;
  const say = (words) => {
    clearTimeout(quiet);
    news.textContent = words;
    quiet = setTimeout(() => (news.textContent = ""), 5000);
  };
  setTimeout(() => say(text.textContent), 200);

  const resend = document.getElementById("kc-resend");
  const address = resend?.getAttribute("href");
  const hold = (on) => {
    if (!resend) return;
    resend.classList.toggle("is-disabled", on);
    if (on) resend.setAttribute("aria-disabled", "true");
    else resend.removeAttribute("aria-disabled");
    if (!address) resend.disabled = on;
    else if (on) resend.removeAttribute("href");
    else resend.setAttribute("href", address);
  };
  hold(true);

  // Counted from the clock, so a tab in the background is right again as soon as somebody looks at it.
  let timer;
  const tick = () => {
    clearTimeout(timer);
    const left = end - performance.now();
    if (left > 0) {
      const seconds = Math.ceil(left / 1000);
      text.textContent = seconds === 1 ? afOne : afMany.replace("#", seconds);
      timer = setTimeout(tick, left - (seconds - 1) * 1000);
      return;
    }
    document.removeEventListener("visibilitychange", tick);
    text.textContent = afOver;
    hold(false);
    say(afOver);
  };
  document.addEventListener("visibilitychange", tick);
  tick();
});
