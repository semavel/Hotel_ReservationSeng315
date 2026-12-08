import { BadRequestException } from '@nestjs/common';

/** Midnight (UTC) of the current day. Date-only strings like "2026-12-20" are parsed as UTC midnight. */
export function startOfTodayUtc(): Date {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

/** Shared by booking and availability search: valid range, and nothing in the past. */
export function assertValidStay(checkIn: Date, checkOut: Date) {
  if (isNaN(+checkIn) || isNaN(+checkOut)) throw new BadRequestException('Invalid dates');
  const today = startOfTodayUtc();
  if (checkIn < today) throw new BadRequestException('checkIn cannot be in the past');
  if (checkOut <= checkIn) throw new BadRequestException('checkOut must be after checkIn');
}
