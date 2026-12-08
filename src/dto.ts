import { IsDate, IsEmail, IsInt, IsNotEmpty, IsNumber, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { Transform, Type } from 'class-transformer';

const normalizeEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export class RegisterDto {
  @IsString() @IsNotEmpty() @MaxLength(100) name: string;
  @Transform(normalizeEmail) @IsEmail() email: string;
  @IsString() @MinLength(8, { message: 'password must be at least 8 characters' }) @MaxLength(128) password: string;
}

export class LoginDto {
  @Transform(normalizeEmail) @IsEmail() email: string;
  @IsString() @IsNotEmpty() password: string;
}

export class CreateRoomDto {
  @IsString() @IsNotEmpty() @MaxLength(100) name: string;
  @IsString() @IsNotEmpty() @MaxLength(50) type: string;
  @IsNumber() @Min(1) @Max(100000) pricePerNight: number;
}

/** The guest is taken from the login token, never from the request body. */
export class CreateReservationDto {
  @IsInt() roomId: number;
  @Type(() => Date) @IsDate() checkIn: Date;
  @Type(() => Date) @IsDate() checkOut: Date;
}
