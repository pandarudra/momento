export class ToastManager {
  constructor(eventBus) {
    this.container = document.createElement('div');
    this.container.className = 'toast-stack';
    this.container.setAttribute('role', 'status');
    this.container.setAttribute('aria-live', 'polite');
    document.body.appendChild(this.container);

    eventBus.on('toast', ({ message, duration = 2600 }) => {
      if (message) this.show(message, duration);
    });
  }

  show(message, duration = 2600) {
    const el = document.createElement('div');
    el.className = 'toast animate-toast';
    el.textContent = message;
    this.container.appendChild(el);

    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(6px)';
      el.style.transition = 'opacity 180ms ease, transform 180ms ease';
      setTimeout(() => el.remove(), 200);
    }, duration);
  }
}
