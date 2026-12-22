/**
 * Deterministic document fixtures for the committed Playwright integration
 * specs (US-001, ACT-03, ADR 0017).
 *
 * `ETHANOL_KET` and `ETHANOL_MOLFILE` describe the same fixed three-atom C-C-O
 * structure (two single bonds, no aromaticity or wedging) so opening,
 * importing, editing, saving and exporting are reproducible. Tests place the
 * text in the mocked Tauri filesystem under `/docs` (see `e2e/support/tauri.ts`)
 * and never read or write the developer's filesystem.
 */

/** Compact `.ket` document for the fixed three-atom C-C-O fixture. */
export const ETHANOL_KET =
  '{"ket_version":"2.0.0","root":{"nodes":[{"$ref":"mol0"}],"connections":[],"templates":[]},"mol0":{"type":"molecule","atoms":[{"label":"C","location":[0,0,0]},{"label":"C","location":[1.5,0,0]},{"label":"O","location":[3,0,0]}],"bonds":[{"type":1,"atoms":[0,1]},{"type":1,"atoms":[1,2]}]}}';

/** V2000 molfile for the same three-atom C-C-O fixture. */
export const ETHANOL_MOLFILE = `
  zuro-e2e

  3  2  0  0  0  0  0  0  0  0999 V2000
    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    1.5000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    3.0000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0
  1  2  1  0  0  0  0
  2  3  1  0  0  0  0
M  END
`;

/** Absolute mocked-filesystem path of the `.ket` fixture. */
export const ETHANOL_KET_PATH = "/docs/ethanol.ket";

/** Absolute mocked-filesystem path of the molfile fixture. */
export const ETHANOL_MOLFILE_PATH = "/docs/ethanol.mol";
