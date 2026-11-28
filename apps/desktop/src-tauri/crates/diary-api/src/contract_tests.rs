// The types generated from spec/api/contract-shapes.json must decode what the server sends
// for each shape a generator could get wrong: nullable and optional fields, nullable references,
// unions told apart by `kind`.
use crate::contract_shapes::{
    ErrorDto, ShapeChangesDto, ShapeChangesDtoChangesItem, ShapeEntryDto,
};

#[test]
fn nullable_and_optional_fields_decode_as_none() {
    let entry: ShapeEntryDto = serde_json::from_str(
        r#"{"id":"0190a1b2-0000-7000-8000-000000000001","title":null,"audio":null,"tags":[]}"#,
    )
    .unwrap();
    assert_eq!(entry.title, None);
    assert_eq!(entry.note, None);
    assert!(entry.audio.is_none());
}

#[test]
fn a_nullable_reference_decodes_the_referenced_object() {
    let entry: ShapeEntryDto = serde_json::from_str(
        r#"{"id":"1","title":"Walk","note":"n","audio":{"durationMs":61234,"loudnessLufs":null},"tags":["ľubo"]}"#,
    )
    .unwrap();
    let audio = entry.audio.unwrap();
    assert_eq!(audio.duration_ms, 61234);
    assert_eq!(audio.loudness_lufs, None);
    assert_eq!(entry.tags, ["ľubo"]);
}

#[test]
fn a_change_is_selected_by_its_kind() {
    let page: ShapeChangesDto = serde_json::from_str(
        r#"{"epoch":"e1","nextSince":14,"hasMore":false,"changes":[
          {"kind":"entry.upsert","seq":12,"data":{"id":"1","title":null,"audio":null,"tags":[]}},
          {"kind":"entry.delete","seq":13,"id":"2"},
          {"kind":"tag.delete","seq":14,"name":"ľubo"}
        ]}"#,
    )
    .unwrap();
    let seen: Vec<String> = page
        .changes
        .iter()
        .map(|change| match change {
            ShapeChangesDtoChangesItem::EntryUpsertChangeDto(c) => {
                format!("upsert {} @{}", c.data.id, c.seq)
            }
            ShapeChangesDtoChangesItem::EntryDeleteChangeDto(c) => {
                format!("delete {} @{}", c.id, c.seq)
            }
            ShapeChangesDtoChangesItem::TagDeleteChangeDto(c) => {
                format!("untag {} @{}", c.name, c.seq)
            }
        })
        .collect();
    assert_eq!(seen, ["upsert 1 @12", "delete 2 @13", "untag ľubo @14"]);
    assert_eq!(page.next_since, 14);
}

#[test]
fn an_unknown_kind_fails_to_decode() {
    let page = serde_json::from_str::<ShapeChangesDto>(
        r#"{"epoch":"e","nextSince":1,"hasMore":false,"changes":[{"kind":"future.thing","seq":1}]}"#,
    );
    assert!(page.is_err());
}

#[test]
fn the_error_shape_carries_a_stable_code() {
    let error: ErrorDto =
        serde_json::from_str(r#"{"code":"entry.deleted","message":"Entry is in the trash"}"#)
            .unwrap();
    assert_eq!(error.code, "entry.deleted");
}

#[test]
fn the_health_answer_decodes_with_the_generated_type() {
    let health: crate::types::HealthDto = serde_json::from_str(
        r#"{"status":"ok","version":"0.1.3","apiVersion":"1","minClientVersion":"0.1.0",
            "instanceId":"i1","serverTime":"2026-11-27T10:00:00.000Z"}"#,
    )
    .unwrap();
    assert_eq!(health.min_client_version, "0.1.0");
}
