// The start that failed: what happened, a button to try again, the technical text folded under it.

export function bootErrorView(err, words, { doc = document, reload = () => location.reload() } = {}) {
    const el = (tag, text, cls) => {
        const e = doc.createElement(tag);
        if (text) e.textContent = text;
        if (cls) e.className = cls;
        return e;
    };
    const box = el('div', '', 'boot-error');
    box.setAttribute('role', 'alert');
    const retry = el('button', words.retry, 'btn btn--primary');
    retry.type = 'button';
    retry.addEventListener('click', reload);
    const details = el('details');
    details.append(el('summary', words.details), el('pre', String((err && err.stack) || err)));
    box.append(el('h1', words.title), el('p', words.help), retry, details);
    return box;
}
