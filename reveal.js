const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

if (!reducedMotion.matches && "IntersectionObserver" in window && "animate" in Element.prototype) {
  const reveal = new IntersectionObserver((entries, observer) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      const animate = () => {
        if (reducedMotion.matches || !target.naturalWidth) return;
        target.animate(
          [{ opacity: 0.4, transform: "translateY(12px)" }, { opacity: 1, transform: "translateY(0)" }],
          { duration: 480, easing: "ease-out" }
        );
      };
      if (target.complete) animate();
      else target.addEventListener("load", animate, { once: true });
    }
  }, { threshold: 0.18 });

  document.querySelectorAll("img[data-reveal]").forEach((photo) => reveal.observe(photo));
}
