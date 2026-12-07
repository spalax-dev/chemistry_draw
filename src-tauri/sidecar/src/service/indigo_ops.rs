//! High-level Indigo operations.
//!
//! Each function manages sessions, handles cleanup, and maps errors to
//! [`AppError`].

use crate::error::AppError;
use crate::ffi::indigo;
use crate::service::types::CalculateResponse;

/// Loads a structure, generates its 2D coordinates and serializes it.
///
/// Runs `indigoLoadMoleculeFromString`, then `indigoLayout`, then the serializer
/// selected by substring-matching `output_format`: canonical SMILES, CML,
/// CDXML, Ket JSON or rxnfile; anything else (including molfile MIME types) uses
/// the V2000 molfile writer. The handle is freed by the converter.
///
/// # Errors
///
/// [`AppError::BadRequest`] when Indigo cannot parse `structure`;
/// [`AppError::Internal`] when serialization fails. An unrecognised
/// `output_format` is not an error: it silently falls back to molfile.
pub fn convert(structure: &str, output_format: &str) -> Result<String, AppError> {
    let _sid = indigo::init_session().map_err(AppError::internal)?;
    let handle = indigo::load_structure(structure).map_err(AppError::bad_request)?;
    indigo::layout(handle);
    indigo::convert(handle, output_format).map_err(AppError::internal)
}

/// Converts a structure to Indigo's aromatic representation before serializing.
///
/// Runs `indigoAromatize` (implicit hydrogen detection and aromaticity
/// perception) on a freshly loaded molecule, then `indigoLayout` and the
/// serializer chosen by `output_format` with the same dispatch as [`convert`].
///
/// # Errors
///
/// [`AppError::BadRequest`] for unparseable input; [`AppError::Internal`] when
/// aromatization or serialization fails.
pub fn aromatize(structure: &str, output_format: &str) -> Result<String, AppError> {
    let _sid = indigo::init_session().map_err(AppError::internal)?;
    let handle = indigo::load_structure(structure).map_err(AppError::bad_request)?;
    indigo::aromatize(handle).map_err(AppError::internal)?;
    indigo::layout(handle);
    indigo::convert(handle, output_format).map_err(AppError::internal)
}

/// Converts a structure to its Kekulé form before serializing it.
///
/// Runs `indigoDearomatize` on a freshly loaded molecule, then `indigoLayout`
/// and the serializer chosen by `output_format` with the same dispatch as
/// [`convert`]. Use it before formats that cannot express aromatic bonds.
///
/// # Errors
///
/// [`AppError::BadRequest`] for unparseable input; [`AppError::Internal`] when
/// dearomatization or serialization fails.
pub fn dearomatize(structure: &str, output_format: &str) -> Result<String, AppError> {
    let _sid = indigo::init_session().map_err(AppError::internal)?;
    let handle = indigo::load_structure(structure).map_err(AppError::bad_request)?;
    indigo::dearomatize(handle).map_err(AppError::internal)?;
    indigo::layout(handle);
    indigo::convert(handle, output_format).map_err(AppError::internal)
}

/// Recomputes 2D coordinates and serializes the laid-out structure.
///
/// Runs `indigoLayout`, which replaces any coordinates present in
/// `structure`, then serializes through the format dispatch described on
/// [`convert`]. Use it to normalise input that has no usable depiction.
///
/// # Errors
///
/// [`AppError::BadRequest`] for unparseable input; [`AppError::Internal`] when
/// serialization fails.
pub fn layout(structure: &str, output_format: &str) -> Result<String, AppError> {
    let _sid = indigo::init_session().map_err(AppError::internal)?;
    let handle = indigo::load_structure(structure).map_err(AppError::bad_request)?;
    indigo::layout(handle);
    indigo::convert(handle, output_format).map_err(AppError::internal)
}

/// Normalises the 2D depiction with Indigo's cleaner before serializing it.
///
/// Runs `indigoClean2d`, which fixes bond lengths, angles and overlapping
/// atoms, then serializes through the format dispatch described on [`convert`].
/// Unlike [`layout`], it does not discard the input coordinates wholesale.
///
/// # Errors
///
/// [`AppError::BadRequest`] for unparseable input; [`AppError::Internal`] when
/// serialization fails.
pub fn clean(structure: &str, output_format: &str) -> Result<String, AppError> {
    let _sid = indigo::init_session().map_err(AppError::internal)?;
    let handle = indigo::load_structure(structure).map_err(AppError::bad_request)?;
    indigo::clean2d(handle);
    indigo::convert(handle, output_format).map_err(AppError::internal)
}

/// Annotates stereocentres with CIP descriptors and serializes the structure.
///
/// Runs `indigoAddCIPStereoDescriptors`, which assigns R/S and E/Z labels. The
/// labels only survive in formats that carry atom and bond properties, so a
/// molfile (the default output) is the usual target.
///
/// # Errors
///
/// [`AppError::BadRequest`] for unparseable input; [`AppError::Internal`] when
/// descriptor assignment or serialization fails.
pub fn calculate_cip(structure: &str, output_format: &str) -> Result<String, AppError> {
    let _sid = indigo::init_session().map_err(AppError::internal)?;
    let handle = indigo::load_structure(structure).map_err(AppError::bad_request)?;
    indigo::calculate_cip(handle).map_err(AppError::internal)?;
    indigo::convert(handle, output_format).map_err(AppError::internal)
}

/// Computes atom-to-atom mapping for a reaction and serializes it.
///
/// Parses `reaction` with `indigoLoadReactionFromString` (rxnfile or reaction
/// SMILES), runs `indigoAutomap` in `discard` mode so existing maps are
/// replaced, then serializes through the format dispatch described on
/// [`convert`] — the default molfile path produces an rxnfile for reactions.
///
/// # Errors
///
/// [`AppError::BadRequest`] when the reaction cannot be parsed;
/// [`AppError::Internal`] when mapping or serialization fails.
pub fn automap(reaction: &str, output_format: &str) -> Result<String, AppError> {
    let _sid = indigo::init_session().map_err(AppError::internal)?;
    let handle = indigo::load_reaction(reaction).map_err(AppError::bad_request)?;
    indigo::automap(handle, "discard").map_err(AppError::internal)?;
    indigo::convert(handle, output_format).map_err(AppError::internal)
}

/// Renders a laid-out structure to an image byte buffer.
///
/// Accepts both bare media types and their `;base64` variants. `image/png`,
/// `image/svg+xml` and `application/pdf` map to Indigo's `png`, `svg` and `pdf`
/// render formats; any other value is passed to Indigo unchanged. The raw bytes
/// are returned together with the response content type, with a trailing
/// `;base64` stripped — base64 encoding is the transport's job.
///
/// # Errors
///
/// [`AppError::BadRequest`] for unparseable input; [`AppError::Internal`] when
/// the render format cannot be set or Indigo fails to produce the buffer.
pub fn render(structure: &str, output_format: &str) -> Result<(Vec<u8>, String), AppError> {
    let _sid = indigo::init_session().map_err(AppError::internal)?;
    let handle = indigo::load_structure(structure).map_err(AppError::bad_request)?;
    indigo::layout(handle);

    let fmt = match output_format {
        "image/png" | "image/png;base64" => "png",
        "image/svg+xml" | "image/svg+xml;base64" => "svg",
        "application/pdf" | "application/pdf;base64" => "pdf",
        other => other,
    };

    let buf = indigo::render_to_buffer(handle, fmt).map_err(AppError::internal)?;
    let is_base64 = output_format.contains("base64");
    let content_type = if is_base64 {
        output_format.trim_end_matches(";base64").to_owned()
    } else {
        output_format.to_owned()
    };
    Ok((buf, content_type))
}

/// Computes the requested molecular properties in a single Indigo session.
///
/// `properties` uses the REST names `molecular-weight`, `gross`,
/// `most-abundant-mass`, `monoisotopic-mass` and `mass-composition`. Masses are
/// formatted as decimal strings with four places; unrequested fields stay
/// `None` and are skipped during serialization. Unknown names are ignored
/// rather than rejected, so new Ketcher properties degrade gracefully.
///
/// # Errors
///
/// [`AppError::BadRequest`] when `structure` cannot be parsed;
/// [`AppError::Internal`] when a session cannot be allocated. A property that
/// Indigo cannot compute yields an empty string or `0`, not an error.
pub fn calculate(structure: &str, properties: &[String]) -> Result<CalculateResponse, AppError> {
    let _sid = indigo::init_session().map_err(AppError::internal)?;
    let handle = indigo::load_structure(structure).map_err(AppError::bad_request)?;

    let mut res = CalculateResponse::default();
    for p in properties {
        match p.as_str() {
            "molecular-weight" => {
                res.molecular_weight = Some(format!("{:.4}", indigo::calculate_mw(handle)));
            }
            "gross" => {
                res.gross = Some(indigo::calculate_gross(handle));
            }
            "most-abundant-mass" => {
                res.most_abundant_mass = Some(format!(
                    "{:.4}",
                    indigo::calculate_most_abundant_mass(handle)
                ));
            }
            "monoisotopic-mass" => {
                res.monoisotopic_mass = Some(format!(
                    "{:.4}",
                    indigo::calculate_monoisotopic_mass(handle)
                ));
            }
            "mass-composition" => {
                res.mass_composition = Some(indigo::calculate_mass_composition(handle));
            }
            _ => {}
        }
    }
    Ok(res)
}

/// Runs Indigo's structure validation and returns its JSON report.
///
/// `types` names the checks (for example `valence`, `stereo`,
/// `overlapping_atoms`). `valence` and `chiral_flag` are appended when absent
/// because Ketcher omits them and Indigo needs them to validate correctly. The
/// list is serialized as a JSON array for `indigoCheckObj`, and its JSON array
/// of findings is returned unchanged (`[]` when nothing is reported).
///
/// # Errors
///
/// [`AppError::Internal`] when the session cannot be allocated, the type list
/// cannot be serialized, or Indigo cannot load or check the structure.
pub fn check(structure: &str, types: &[String]) -> Result<String, AppError> {
    // Ketcher sometimes omits `valence` and `chiral_flag` from the request.
    // The Indigo API needs them to validate correctly, so we inject them.
    let mut types = types.to_vec();
    for required in &["valence", "chiral_flag"] {
        if !types.iter().any(|t| t == *required) {
            types.push(required.to_string());
        }
    }
    tracing::info!("POST /v2/indigo/check types={types:?}");
    let _sid = indigo::init_session().map_err(AppError::internal)?;
    let types_json =
        serde_json::to_string(&types).map_err(|e| AppError::internal(anyhow::anyhow!(e)))?;
    indigo::check_structure(structure, &types_json).map_err(AppError::internal)
}
