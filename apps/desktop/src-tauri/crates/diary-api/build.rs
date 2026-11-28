// Generates the API types from the server's OpenAPI document at build time: they are never written
// by hand and never committed. The document's schemas are JSON Schema already; `json_schema` only
// moves the references and leaves out what typify should not see.
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};
use typify::{TypeSpace, TypeSpaceSettings};

fn main() {
    // Read when the script runs, not when it is compiled: a build script cargo reuses from
    // another checkout of the same code must still read this one's document.
    let manifest = std::env::var("CARGO_MANIFEST_DIR").expect("cargo sets CARGO_MANIFEST_DIR");
    let root = Path::new(&manifest).join("../../../../..");
    let out = PathBuf::from(std::env::var("OUT_DIR").expect("cargo sets OUT_DIR"));
    generate(&root.join("spec/api/openapi.json"), &out.join("api.rs"));
    generate(
        &root.join("spec/api/contract-shapes.json"),
        &out.join("contract_shapes.rs"),
    );
}

fn generate(document: &Path, output: &Path) {
    println!("cargo:rerun-if-changed={}", document.display());
    let text = std::fs::read_to_string(document).expect("the OpenAPI document is readable");
    let openapi: Value = serde_json::from_str(&text).expect("the OpenAPI document is JSON");
    let schemas = openapi["components"]["schemas"].clone();
    let root = serde_json::json!({
        "$schema": "http://json-schema.org/draft-07/schema#",
        "definitions": json_schema(schemas),
    });
    let root: schemars::schema::RootSchema =
        serde_json::from_value(root).expect("the schemas are JSON Schema");
    let mut space = TypeSpace::new(&TypeSpaceSettings::default());
    space
        .add_root_schema(root)
        .expect("typify understands every schema");
    let stream = space.to_stream().expect("typify writes the types");
    let file: syn::File = syn::parse2(stream).expect("typify writes Rust");
    std::fs::write(output, prettyplease::unparse(&file)).expect("the types are written");
}

/// References point at `definitions`, and what only the server checks (lengths, patterns,
/// ranges, formats) and what only documents (examples, the discriminator, whose mapping the
/// `kind` enums repeat) is left out, so the types decode whatever the server sends.
fn json_schema(value: Value) -> Value {
    match value {
        Value::Array(items) => Value::Array(items.into_iter().map(json_schema).collect()),
        Value::Object(object) => {
            let mut out = Map::new();
            for (key, value) in object {
                // Under `properties` the keys are field names, never keywords to strip.
                if key == "properties"
                    && let Value::Object(fields) = value
                {
                    let fields = fields
                        .into_iter()
                        .map(|(name, schema)| (name, json_schema(schema)));
                    out.insert(key, Value::Object(fields.collect()));
                    continue;
                }
                match key.as_str() {
                    "example" | "discriminator" | "pattern" | "format" | "minLength"
                    | "maxLength" | "minimum" | "maximum" => {}
                    "$ref" => {
                        let target = value
                            .as_str()
                            .expect("a reference is a string")
                            .replace("#/components/schemas/", "#/definitions/");
                        out.insert(key, Value::String(target));
                    }
                    _ => {
                        out.insert(key, json_schema(value));
                    }
                }
            }
            Value::Object(out)
        }
        other => other,
    }
}
