"use client"
import { Button } from "./button"
import { useState } from "react"
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "./alert-dialog"
export function useConfirm() {
  const [request, setRequest] = useState<{
    message: string
    resolve: (v: boolean) => void
  }>()
  const confirm = (message: string) =>
    new Promise<boolean>((resolve) => setRequest({ message, resolve }))
  function finish(answer: boolean) {
    request?.resolve(answer)
    setRequest(undefined)
  }
  const confirmation = (
    <AlertDialog
      open={!!request}
      onOpenChange={(open) => {
        if (!open) finish(false)
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Confirm action</AlertDialogTitle>
          <AlertDialogDescription className="max-h-[50dvh] overflow-auto break-all whitespace-pre-wrap">
            {request?.message}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="outline">Cancel</Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button onClick={() => finish(true)}>Continue</Button>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
  return { confirm, confirmation }
}
