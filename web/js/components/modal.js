import { escapeHtml } from '../utils/format-time.js';
import { icon } from '../utils/icons.js';

/** Questions and choices. A native <dialog> keeps focus inside, closes on Escape and gives focus back. */
export class ModalDialog {
  constructor() {
    this.el = document.createElement('dialog');
    this.el.className = 'modal-card';
    document.body.append(this.el);
    this.el.addEventListener('click', (e) => {
      if (e.target === this.el) this.el.close(); // the backdrop
    });
  }

  /**
   * Shows a form and resolves with what was submitted, or null if it was dismissed. `check` may look at
   * the answer first: it returns (or promises) what is wrong with it, which keeps the form open.
   */
  show(title, body, read, check) {
    if (this.el.open) this.el.close();
    this.el.setAttribute('aria-label', title);
    this.el.innerHTML = `
      <form method="dialog" class="modal-card__form" novalidate>
        <div class="modal-card__head">
          <h2 class="section-heading">${escapeHtml(title)}</h2>
          <button type="button" class="icon-btn" data-dismiss aria-label="Close">${icon('close')}</button>
        </div>
        ${body}
      </form>`;
    this.el.querySelectorAll('[data-dismiss]').forEach((b) => b.addEventListener('click', () => this.el.close()));
    return new Promise((resolve) => {
      let answer = null;
      const form = this.el.firstElementChild;
      form.addEventListener('submit', async (e) => {
        const button = e.submitter;
        if (check) {
          e.preventDefault();
          if (form.ariaBusy) return;
          form.ariaBusy = 'true';
          const isFine = await check();
          form.ariaBusy = null;
          if (!isFine || !form.isConnected || !this.el.open) return;
        }
        answer = read(button);
        this.el.close();
      });
      this.el.addEventListener('close', () => resolve(answer), { once: true });
      this.el.showModal();
      this.el.querySelector('[autofocus]')?.focus();
    });
  }

  prompt({ title, label, initialValue = '', placeholder = '', confirmText = 'Save', maxLength = 80, check = () => '' }) {
    const input = () => this.el.querySelector('input');
    const answer = () => input().value.trim();
    const complain = (problem) => {
      this.el.querySelector('.field__error').textContent = problem;
      input().ariaInvalid = problem ? 'true' : null;
    };
    const asked = this.show(
      title,
      `<label class="field">
        <span class="secondary">${escapeHtml(label)}</span>
        <input type="text" class="input-field" value="${escapeHtml(initialValue)}" placeholder="${escapeHtml(placeholder)}" required maxlength="${maxLength}" aria-describedby="field-error" autofocus />
        <span class="field__error" id="field-error" role="alert"></span>
      </label>
      <div class="modal-card__actions">
        <button type="button" class="btn btn--secondary" data-dismiss>Cancel</button>
        <button type="submit" class="btn btn--primary">${escapeHtml(confirmText)}</button>
      </div>`,
      answer,
      async () => {
        const field = input();
        const problem = answer() ? await check(answer()) : 'This cannot be empty';
        if (field !== input()) return false; // dismissed, and another question is open
        complain(problem);
        if (problem) field.focus();
        return !problem;
      }
    );
    input().addEventListener('input', () => complain(''));
    return asked;
  }

  confirm({ title, message, confirmText }) {
    return this.show(
      title,
      `<p class="secondary">${escapeHtml(message)}</p>
      <div class="modal-card__actions">
        <button type="button" class="btn btn--secondary" data-dismiss autofocus>Cancel</button>
        <button type="submit" class="btn btn--primary">${escapeHtml(confirmText)}</button>
      </div>`,
      () => true
    );
  }

  /** Resolves with 'files', 'folder', 'youtube' or null. */
  chooseSource(isDesktop) {
    const note = isDesktop
      ? 'Your files stay where they are. Link a folder and new songs in it show up by themselves. You can also drop songs or folders on the window.'
      : 'In the browser, songs you add here last until you close the tab. You can also drop files on the page.';
    return this.show(
      'Add music',
      `<p class="secondary">${note}</p>
      <div class="modal-card__choices">
        <button type="submit" class="btn btn--primary" value="folder" autofocus>${icon('folder')} <span>${isDesktop ? 'Link a folder' : 'Choose a folder'}</span></button>
        <button type="submit" class="btn btn--secondary" value="files">${icon('music')} <span>Choose songs</span></button>
        <button type="submit" class="btn btn--secondary" value="youtube">${icon('link')} <span>Paste a YouTube link</span></button>
      </div>`,
      (button) => button.value
    );
  }
}
