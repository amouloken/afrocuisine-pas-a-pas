const selection = document.getElementById("duree-choisie");

function showSelection(input) {
  const label = input.closest("label");
  const duration = label.querySelector("span").textContent;
  const price = label.querySelector("strong").textContent;
  selection.textContent = "Formule sélectionnée · " + duration + " à " + price;
  selection.hidden = false;
}

for (const input of document.querySelectorAll('input[name="duree"]')) {
  input.addEventListener("change", () => { if (input.checked) showSelection(input); });
  if (input.checked) showSelection(input);
}
