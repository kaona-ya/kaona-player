// The notes an update shows (release-all.mjs, release-desktop.mjs): the
// commits' subjects since the last version, as Lucas reads them. Merges of
// main into a branch and « Merge remote-tracking branch… » say nothing and
// go; « Fusion de <branche> : <ce qu'elle apporte> » keeps what it brings;
// « feat(x): » and the like lose their prefix.

const NOISE = /^(chore|docs|test|style|ci|build|merge|wip)\b/i;

export function releaseNotes(subjects, max = 12) {
    const out = [];
    for (const raw of subjects || []) {
        let s = String(raw || '').trim();
        if (!s || NOISE.test(s)) continue;
        if (/^fusion\b/i.test(s)) {
            // « Fusion de main dans x », « Fusion de origin/main (…) » : a branch brought up to date.
            if (/^fusion de (la branche )?(origin\/)?main\b/i.test(s)) continue;
            const m = /^fusion(?: de)?(?: la branche)? [^\s:]+(?: \([^)]*\))?\s*:\s*(.+)$/i.exec(s);
            if (!m) continue;
            s = m[1];
        }
        s = s.replace(/^(feat|fix|perf|refactor)(\([^)]*\))?!?:\s*/i, '').trim();
        if (!s) continue;
        s = s.charAt(0).toUpperCase() + s.slice(1);
        if (!out.includes(s)) out.push(s);
        if (out.length >= max) break;
    }
    return out.join(' ; ');
}
