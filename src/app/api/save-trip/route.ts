import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import {
  authorizeRequest,
  authErrorResponse,
  MAX_STORED_TRIPS,
  validateTripPayload,
  type TripPayload,
} from "@/lib/apiProtect";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function readTripLog(filePath: string): TripPayload[] {
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8")) as unknown;
    return Array.isArray(parsed) ? (parsed as TripPayload[]) : [];
  } catch (error) {
    console.error("Error parsing all-trips.json:", error);
    return [];
  }
}

export async function POST(request: NextRequest) {
  const auth = await authorizeRequest(request);
  if (!auth.ok) {
    return authErrorResponse(auth);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON body" },
      { status: 400 }
    );
  }

  const validated = validateTripPayload(body);
  if (!validated.ok) {
    return NextResponse.json(
      { success: false, error: validated.error },
      { status: 400 }
    );
  }

  const tripData: TripPayload = {
    ...validated.trip,
    tripTimestamp: new Date().toISOString(),
  };

  try {
    const dataDir = path.join(process.cwd(), "data");
    const lastTripFile = path.join(dataDir, "last-trip.json");
    const allTripsFile = path.join(dataDir, "all-trips.json");

    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }

    const allTrips = readTripLog(allTripsFile);
    if (allTrips.length >= MAX_STORED_TRIPS) {
      return NextResponse.json(
        { success: false, error: "Trip log is full" },
        { status: 409 }
      );
    }

    fs.writeFileSync(lastTripFile, JSON.stringify(tripData, null, 2));
    allTrips.push(tripData);
    fs.writeFileSync(allTripsFile, JSON.stringify(allTrips, null, 2));

    return NextResponse.json({
      success: true,
      message: "Trip data saved successfully",
      tripId: tripData.tripTimestamp,
    });
  } catch (error) {
    console.error("Error saving trip data:", error);
    return NextResponse.json(
      { success: false, error: "Failed to save trip data" },
      { status: 500 }
    );
  }
}
