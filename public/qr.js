const copyButton = document.querySelector("#copy");
const printButton = document.querySelector("#print");
const themeButton = document.querySelector("#theme");

printButton.addEventListener("click", () => {
  window.print();
});

copyButton.addEventListener("click", async () => {
  const url = copyButton.dataset.url || "";
  const restore = () => {
    window.setTimeout(() => {
      copyButton.textContent = "Copy link";
    }, 1600);
  };
  try {
    await navigator.clipboard.writeText(url);
    copyButton.textContent = "Copied";
  } catch {
    copyButton.textContent = "Copy failed";
  }
  restore();
});

themeButton.addEventListener("click", () => {
  const light = document.body.classList.toggle("theme-light");
  themeButton.textContent = light ? "Dark" : "Print-Light";
});
