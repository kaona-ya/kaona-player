// The version an updater signature is bound to. The apps refuse an update whose
// signature does not name the version kaona-api announces (`requireSignedVersion` in plugins.updater of
// src-tauri/ and video/src-tauri/tauri.conf.json): without it, a crafted answer could pair a new version number
// with an older, genuinely signed release. The bundler (CLI 2.12) writes `version:` in the trusted comment;
// `tauri signer sign` only with --app-version. Every release script checks here before it sends anything, so a
// release the apps would refuse is never published.

/** `version:` of the trusted comment of a .sig (its base64 text, as the manifest carries it), or ''. */
export function signedVersion(sigB64) {
    let text = '';
    try { text = Buffer.from(String(sigB64 || '').trim(), 'base64').toString('utf8'); } catch { return ''; }
    const line = text.split(/\r?\n/).find((l) => l.startsWith('trusted comment: ')) || '';
    const field = line.slice('trusted comment: '.length).split('\t').find((f) => f.startsWith('version:'));
    return field ? field.slice('version:'.length).trim() : '';
}

/** Why a signature cannot go out for `version`, or '' when it can. */
export function signedVersionProblem(sigB64, version) {
    const v = signedVersion(sigB64);
    if (!v) return `la signature ne nomme pas sa version (« version: » absent du commentaire de confiance) : supprimer le .sig et resigner avec --app-version ${version}`;
    if (v !== String(version)) return `la signature est liée à la version ${v}, pas à ${version}`;
    return '';
}

/** The arguments of `tauri signer sign` for `file`, bound to `version`. */
export const signArgs = (file, version, extra = []) => ['signer', 'sign', ...extra, '--app-version', String(version), file];
