// L9_META: layer=validation, role=json_schema_2020_compiler_types, status=active, version=1.0.0
export function compile(root: object): (value: unknown) => { valid: boolean; error: string | null };
