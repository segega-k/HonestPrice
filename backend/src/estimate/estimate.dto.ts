import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsOptional,
  IsPositive,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  BALCONY_TYPES,
  BATHROOM_TYPES,
  BUILDING_TYPES,
  CURRENCIES,
  FURNISHINGS,
  LAYOUTS,
  PROPERTY_TYPES,
  RENOVATIONS,
  type BalconyType,
  type BathroomType,
  type BuildingType,
  type Currency,
  type EstimateRequest,
  type Furnishing,
  type Layout,
  type PropertyType,
  type Renovation,
} from '../../../shared/contract';

class LatLonDto {
  @IsLatitude() lat: number;
  @IsLongitude() lon: number;
}

class OfferedPriceDto {
  @IsNumber() @IsPositive() amount: number;
  @IsIn(CURRENCIES) currency: Currency;
}

/** Runtime validation of shared/contract.ts → EstimateRequest. Keep both in sync. */
export class EstimateRequestDto implements EstimateRequest {
  @ValidateNested() @Type(() => LatLonDto) location: LatLonDto;

  @IsIn(PROPERTY_TYPES) property_type: PropertyType;
  @IsInt() @Min(1) @Max(10) rooms: number;
  @IsNumber() @Min(10) @Max(500) total_area: number;
  /** Required for apartments; ignored for houses. */
  @ValidateIf((o) => o.property_type === 'apartment') @IsInt() @Min(1) @Max(60) floor?: number | null;
  @IsInt() @Min(1) @Max(60) floors_total: number;
  @IsOptional() @IsIn(LAYOUTS) layout?: Layout | null;
  /** Houses only, сотки. */
  @IsOptional() @IsNumber() @Min(0.5) @Max(100) land_area?: number | null;

  @IsOptional() @IsNumber() @Min(5) @Max(400) living_area?: number | null;
  @IsOptional() @IsNumber() @Min(2) @Max(100) kitchen_area?: number | null;
  @IsOptional() @IsIn(BUILDING_TYPES) building_type?: BuildingType | null;
  @IsOptional() @IsInt() @Min(1900) @Max(2030) year_built?: number | null;
  @IsOptional() @IsBoolean() is_new_building?: boolean | null;
  @IsOptional() @IsIn(RENOVATIONS) renovation?: Renovation | null;
  @IsOptional() @IsIn(FURNISHINGS) furnishing?: Furnishing | null;
  @IsOptional() @IsIn(BATHROOM_TYPES) bathroom_type?: BathroomType | null;
  @IsOptional() @IsInt() @Min(1) @Max(5) bathrooms_count?: number | null;
  @IsOptional() @IsIn(BALCONY_TYPES) balcony?: BalconyType | null;
  @IsOptional() @IsBoolean() has_parking?: boolean | null;
  @IsOptional() @IsBoolean() has_elevator?: boolean | null;

  @IsOptional() @ValidateNested() @Type(() => OfferedPriceDto) offered_price?: OfferedPriceDto | null;
}
