export interface Project {
  id: string;
  name: string;
  description: string | null;
  schema_version: number;
  created_at: string;
  updated_at: string;
}

export type AssetKind =
  'original' | 'intermediate' | 'mask' | 'reconstruction' | 'preview' | 'export';

/** Asset metadata. Dimensions are in original-image pixels. */
export interface Asset {
  id: string;
  project_id: string;
  kind: AssetKind;
  original_filename: string;
  mime_type: string;
  image_format: string;
  width: number;
  height: number;
  file_size: number;
  sha256: string;
  created_at: string;
  parent_asset_id: string | null;
  content_url: string;
}
