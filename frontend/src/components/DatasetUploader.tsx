import { useState } from "react";
import { uploadDatasetZipAndWait } from "../api";
import type { UploadResult } from "../types";

export function DatasetUploader(props: {
	onProcessingStart: () => void;
	onSuccess: (res: UploadResult) => void;
	onError: (message: string) => void;
}) {
	const [file, setFile] = useState<File | null>(null);
	const [busy, setBusy] = useState(false);

	async function onUpload() {
		if (!file) return;

		props.onProcessingStart();
		setBusy(true);
		try {
			const res = await uploadDatasetZipAndWait(file);
			props.onSuccess(res);
		} catch (e: any) {
			props.onError(e?.message ?? String(e));
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className="uploader">
			<input
				type="file"
				accept=".zip,application/zip"
				disabled={busy}
				onChange={(e) => setFile(e.target.files?.[0] ?? null)}
			/>
			<button className="btn" disabled={!file || busy} onClick={onUpload}>
				{busy ? "Uploading…" : "Upload"}
			</button>
			<div className="muted">
				Tip: use <code>partial-pair.zip</code> for faster testing.
			</div>
		</div>
	);
}


