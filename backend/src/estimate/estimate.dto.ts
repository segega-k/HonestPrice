import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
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
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  BALCONY_TYPES,
  BATHROOM_TYPES,
  BUILDING_TYPES,
  CURRENCIES,
  DESCRIPTION_MAX_LENGTH,
  FURNISHINGS,
  LAYOUTS,
  MODEL_IDS,
  PROPERTY_TYPES,
  RENOVATIONS,
  type BalconyType,
  type BathroomType,
  type BuildingType,
  type Currency,
  type EstimateRequest,
  type Furnishing,
  type Layout,
  type ModelId,
  type PropertyType,
  type Renovation,
} from '../../../shared/contract';

// enum values for OpenAPI (swagger expects mutable arrays)
const e = <T extends string>(values: readonly T[]) => [...values];
const optional = { nullable: true } as const;

class LatLonDto {
  @ApiProperty({ example: 41.3668 }) @IsLatitude() lat: number;
  @ApiProperty({ example: 69.2923 }) @IsLongitude() lon: number;
}

class OfferedPriceDto {
  @ApiProperty({ example: 75000 }) @IsNumber() @IsPositive() amount: number;
  @ApiProperty({ enum: e(CURRENCIES) }) @IsIn(CURRENCIES) currency: Currency;
}

/** Runtime validation of shared/contract.ts → EstimateRequest. Keep both in sync. */
export class EstimateRequestDto implements EstimateRequest {
  @ApiProperty({ type: LatLonDto, description: 'Точка на карте' })
  @ValidateNested() @Type(() => LatLonDto) location: LatLonDto;

  @ApiProperty({ enum: e(PROPERTY_TYPES) })
  @IsIn(PROPERTY_TYPES) property_type: PropertyType;
  @ApiProperty({ minimum: 1, maximum: 10, example: 2 })
  @IsInt() @Min(1) @Max(10) rooms: number;
  @ApiProperty({ minimum: 10, maximum: 2000, example: 55, description: 'м²; для квартиры не больше 500' })
  @IsNumber() @Min(10) @Max(2000) total_area: number;
  /** Required for apartments; ignored for houses. */
  @ApiPropertyOptional({ ...optional, minimum: 1, maximum: 60, example: 4, description: 'Обязателен для квартиры' })
  @ValidateIf((o) => o.property_type === 'apartment') @IsInt() @Min(1) @Max(60) floor?: number | null;
  @ApiProperty({ minimum: 1, maximum: 60, example: 9 })
  @IsInt() @Min(1) @Max(60) floors_total: number;
  @ApiPropertyOptional({ ...optional, enum: e(LAYOUTS), description: 'Только для квартиры' })
  @IsOptional() @IsIn(LAYOUTS) layout?: Layout | null;
  /** Houses only, сотки. */
  @ApiPropertyOptional({ ...optional, minimum: 0.5, maximum: 100, description: 'Только для дома, сотки' })
  @IsOptional() @IsNumber() @Min(0.5) @Max(100) land_area?: number | null;

  @ApiPropertyOptional({ ...optional, minimum: 5, maximum: 1500, description: 'м²' })
  @IsOptional() @IsNumber() @Min(5) @Max(1500) living_area?: number | null;
  @ApiPropertyOptional({ ...optional, minimum: 2, maximum: 100, description: 'м²' })
  @IsOptional() @IsNumber() @Min(2) @Max(100) kitchen_area?: number | null;
  @ApiPropertyOptional({ ...optional, enum: e(BUILDING_TYPES) })
  @IsOptional() @IsIn(BUILDING_TYPES) building_type?: BuildingType | null;
  @ApiPropertyOptional({ ...optional, minimum: 1900, maximum: 2030 })
  @IsOptional() @IsInt() @Min(1900) @Max(2030) year_built?: number | null;
  @ApiPropertyOptional({ ...optional, description: 'Только для квартиры' })
  @IsOptional() @IsBoolean() is_new_building?: boolean | null;
  @ApiPropertyOptional({ ...optional, enum: e(RENOVATIONS) })
  @IsOptional() @IsIn(RENOVATIONS) renovation?: Renovation | null;
  @ApiPropertyOptional({ ...optional, enum: e(FURNISHINGS) })
  @IsOptional() @IsIn(FURNISHINGS) furnishing?: Furnishing | null;
  @ApiPropertyOptional({ ...optional, enum: e(BATHROOM_TYPES) })
  @IsOptional() @IsIn(BATHROOM_TYPES) bathroom_type?: BathroomType | null;
  @ApiPropertyOptional({ ...optional, minimum: 1, maximum: 5 })
  @IsOptional() @IsInt() @Min(1) @Max(5) bathrooms_count?: number | null;
  @ApiPropertyOptional({ ...optional, enum: e(BALCONY_TYPES), description: 'Только для квартиры' })
  @IsOptional() @IsIn(BALCONY_TYPES) balcony?: BalconyType | null;
  @ApiPropertyOptional(optional)
  @IsOptional() @IsBoolean() has_parking?: boolean | null;
  @ApiPropertyOptional({ ...optional, description: 'Только для квартиры' })
  @IsOptional() @IsBoolean() has_elevator?: boolean | null;
  @ApiPropertyOptional({ ...optional, description: 'Только для дома: первая линия (фасад на дорогу)' })
  @IsOptional() @IsBoolean() is_first_line?: boolean | null;

  @ApiPropertyOptional({
    ...optional,
    maxLength: DESCRIPTION_MAX_LENGTH,
    example: 'Светлая квартира с видом на парк, тихий двор',
    description: 'Свободное описание; модель учитывает слова вроде «евроремонт», «новостройка», «парковка»',
  })
  @IsOptional()
  @IsString()
  @MaxLength(DESCRIPTION_MAX_LENGTH, { message: `Описание не длиннее ${DESCRIPTION_MAX_LENGTH} символов` })
  description?: string | null;

  @ApiPropertyOptional({ ...optional, enum: e(MODEL_IDS), description: 'Модель оценки, по умолчанию v1' })
  @IsOptional() @IsIn(MODEL_IDS) model?: ModelId | null;

  @ApiPropertyOptional({ ...optional, type: OfferedPriceDto, description: 'Предложенная цена для проверки' })
  @IsOptional() @ValidateNested() @Type(() => OfferedPriceDto) offered_price?: OfferedPriceDto | null;
}
