import { useState } from "react";
import { uploadDatasetZipAndWait } from "../api";
import type { UploadResult, DatasetKind } from "../types";

export function DatasetUploader(props: {
	onProcessingStart: () => void;
	onSuccess: (res: UploadResult) => void;
	onError: (message: string) => void;
}) {
	const [file, setFile] = useState<File | null>(null);
	const [busy, setBusy] = useState(false);
	const [kind, setKind] = useState<DatasetKind>("course_offerings");

	async function onUpload() {
		if (!file) return;

		props.onProcessingStart();
		setBusy(true);
		try {
			const res = await uploadDatasetZipAndWait(file, kind);
			props.onSuccess(res);
		} catch (e: any) {
			props.onError(e?.message ?? String(e));
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className="uploader">
			<label>
				Dataset type
				<select
					value={kind}
					disabled={busy}
					onChange={(e) => setKind(e.target.value as DatasetKind)}
				>
					<option value="course_offerings">Course offerings</option>
					<option value="facilities">Facilities</option>
				</select>
			</label>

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
				Choose <code>facilities</code> for <code>campus.zip</code>.
			</div>
		</div>
	);
}