const recipeSteps = document.querySelectorAll('.breakfast-step');
const stepNavigation = document.querySelector('.step-navigation');
if (recipeSteps.length && stepNavigation) {
  const previous = stepNavigation.querySelector('[data-previous]');
  const next = stepNavigation.querySelector('[data-next]');
  const progress = stepNavigation.querySelector('progress');
  const status = stepNavigation.querySelector('[role="status"]');
  const storageKey = 'afrocuisine-step-' + document.body.dataset.recipe;
  let current = 0;
  try {
    const saved = Number(localStorage.getItem(storageKey));
    if (Number.isInteger(saved) && saved >= 0 && saved < recipeSteps.length) current = saved;
  } catch {}
  function showStep(moveFocus) {
    recipeSteps.forEach((step, index) => { step.hidden = index !== current; });
    const finalStep = current === recipeSteps.length - 1;
    previous.disabled = current === 0;
    next.textContent = finalStep ? 'Terminer la recette' : 'Étape faite · Suivant';
    progress.value = current + 1;
    status.textContent = 'Étape ' + (current + 1) + ' sur ' + recipeSteps.length;
    try { localStorage.setItem(storageKey, String(current)); } catch {}
    if (moveFocus) recipeSteps[current].querySelector('h2').focus();
  }
  previous.addEventListener('click', () => { if (current > 0) { current -= 1; showStep(true); } });
  next.addEventListener('click', () => {
    if (current < recipeSteps.length - 1) {
      current += 1;
      showStep(true);
    } else {
      status.textContent = 'Recette terminée. Bon appétit !';
      try { localStorage.removeItem(storageKey); } catch {}
    }
  });
  stepNavigation.hidden = false;
  showStep(false);
}