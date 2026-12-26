// Le démarrage qui échoue : ce qui se passe, un bouton pour réessayer, le texte technique replié dessous.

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
