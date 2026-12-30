/** 城市字典项；`name` 是用于界面展示的短名，`fullName` 是来源中的正式名称。 */
export interface CityDictionaryEntry {
  adminCode: string;
  name: string;
  fullName: string;
  province: string;
  /** [经度, 纬度]，GCJ-02。 */
  center: [number, number];
}

export interface CityDictionaryMeta {
  sourceName: string;
  sourceVersion: string;
  sourceUrl: string;
  sourceUpdatedAt: string;
  license: string;
  coordinateSystem: string;
  generatedAt: string;
  cityCount: number;
}
