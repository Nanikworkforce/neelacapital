"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { PinInput } from "@ark-ui/react/pin-input";
import { Loader2 } from "lucide-react";
import { getReservationByPin, demoMode, DEMO_RESERVATION_ID } from "@/lib/supabase";
import { TooManyTriesError, validatePinWithNeelaApi } from "@/lib/neela-api";
import { storeGuestSession } from "@/lib/guest-session";
import { cn } from "@/lib/utils";

interface PinInputComponentProps {
  variant?: "light" | "dark";
}

export default function PinInputComponent({ variant = "light" }: PinInputComponentProps) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isDark = variant === "dark";

  const handleComplete = async (e: { valueAsString: string }) => {
    const pin = e.valueAsString;
    if (!pin || pin.length !== 4 || submitting) return;
    try {
      setSubmitting(true);
      setError(null);

      if (demoMode) {
        router.push(`/dashboard?reservation_id=${DEMO_RESERVATION_ID}&demo=true`);
        return;
      }

      try {
        const session = await validatePinWithNeelaApi(pin);
        storeGuestSession(session.reservation.id, session);
        router.push(`/dashboard?reservation_id=${session.reservation.id}&source=django`);
        return;
      } catch (err) {
        if (err instanceof TooManyTriesError) {
          setError(err.message);
          return;
        }
        // Fall back to Supabase reservations if configured
      }

      const reservation = await getReservationByPin(pin);
      router.push(`/dashboard?reservation_id=${reservation.id}`);
    } catch {
      setError("That code didn't work. Double-check your email and try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="w-full">
      <PinInput.Root onValueComplete={handleComplete} disabled={submitting}>
        <PinInput.Control className="flex justify-center gap-3 sm:gap-3.5">
          {[0, 1, 2, 3].map((_, index) => (
            <PinInput.Input
              key={index}
              index={index}
              inputMode="numeric"
              aria-label={`Digit ${index + 1}`}
              className={cn("pin-cell", isDark && "pin-cell-dark")}
            />
          ))}
        </PinInput.Control>

        {submitting && (
          <div
            className={cn(
              "mt-5 flex items-center justify-center gap-2 text-sm",
              isDark ? "text-white/60" : "text-indigo-600"
            )}
          >
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Opening your stay...</span>
          </div>
        )}

        {error && (
          <div
            className={cn(
              "mt-4 rounded-2xl border px-4 py-3 text-center text-sm sm:text-left",
              isDark
                ? "border-red-400/30 bg-red-500/10 text-red-200"
                : "border-red-200 bg-red-50 text-red-700"
            )}
            role="alert"
          >
            {error}
          </div>
        )}

        <PinInput.HiddenInput />
      </PinInput.Root>
    </div>
  );
}
