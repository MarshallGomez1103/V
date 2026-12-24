"""SQLAlchemy Core schema for VOZ persistence adapters."""

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Column,
    Float,
    ForeignKey,
    Index,
    Integer,
    MetaData,
    String,
    Table,
    Text,
    UniqueConstraint,
    false,
)

NAMING_CONVENTION = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}

metadata = MetaData(naming_convention=NAMING_CONVENTION)

projects = Table(
    "projects",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("name", Text, nullable=False),
    Column("created_at", String(40), nullable=False),
)

media_assets = Table(
    "media_assets",
    metadata,
    Column("id", String(36), primary_key=True),
    Column(
        "project_id",
        String(36),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    ),
    Column("content_sha256", String(64), nullable=False, index=True),
    Column("display_name", Text, nullable=False),
    Column("size_bytes", BigInteger, nullable=False),
    Column("media_type", Text, nullable=True),
    Column("duration_ms", BigInteger, nullable=True),
    Column("created_at", String(40), nullable=False),
    CheckConstraint("size_bytes > 0", name="size_bytes_positive"),
    CheckConstraint(
        "duration_ms IS NULL OR duration_ms > 0",
        name="duration_ms_positive",
    ),
)

transcripts = Table(
    "transcripts",
    metadata,
    Column("id", String(36), primary_key=True),
    Column(
        "project_id",
        String(36),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    ),
    Column(
        "media_asset_id",
        String(36),
        ForeignKey("media_assets.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    ),
    Column("language", Text, nullable=True),
    Column("created_at", String(40), nullable=False),
)

segments = Table(
    "segments",
    metadata,
    Column("id", String(36), primary_key=True),
    Column(
        "transcript_id",
        String(36),
        ForeignKey("transcripts.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    ),
    Column("start_ms", BigInteger, nullable=False),
    Column("end_ms", BigInteger, nullable=False),
    Column("text", Text, nullable=False),
    Column(
        "speaker_id",
        String(36),
        ForeignKey("speakers.id", ondelete="SET NULL"),
        nullable=True,
    ),
    Column("edited", Boolean, nullable=False, server_default=false()),
    Column("revision", Integer, nullable=False, server_default="0"),
    Column("original_text", Text, nullable=True),
    # JSON {"flags": [...], "avg_logprob": x}; NULL when nothing was flagged.
    Column("quality_json", Text, nullable=True),
    CheckConstraint("start_ms >= 0", name="start_ms_non_negative"),
    CheckConstraint("end_ms > start_ms", name="offsets_increasing"),
)

words = Table(
    "words",
    metadata,
    Column("id", String(36), primary_key=True),
    Column(
        "segment_id",
        String(36),
        ForeignKey("segments.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    ),
    Column("start_ms", BigInteger, nullable=False),
    Column("end_ms", BigInteger, nullable=False),
    Column("text", Text, nullable=False),
    CheckConstraint("start_ms >= 0", name="start_ms_non_negative"),
    CheckConstraint("end_ms > start_ms", name="offsets_increasing"),
)

speakers = Table(
    "speakers",
    metadata,
    Column("id", String(36), primary_key=True),
    Column(
        "project_id",
        String(36),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    ),
    Column("name", Text, nullable=False),
    Column("color", String(7), nullable=False),
    Column("created_at", String(40), nullable=False),
    Column("updated_at", String(40), nullable=False),
)

speaker_turns = Table(
    "speaker_turns",
    metadata,
    Column("id", String(36), primary_key=True),
    Column(
        "transcript_id",
        String(36),
        ForeignKey("transcripts.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    ),
    Column("cluster_label", Text, nullable=False),
    Column("start_ms", BigInteger, nullable=False),
    Column("end_ms", BigInteger, nullable=False),
    Column(
        "speaker_id",
        String(36),
        ForeignKey("speakers.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    ),
    CheckConstraint("start_ms >= 0", name="start_ms_non_negative"),
    CheckConstraint("end_ms > start_ms", name="offsets_increasing"),
)

transcription_jobs = Table(
    "transcription_jobs",
    metadata,
    Column("id", String(36), primary_key=True),
    Column(
        "project_id",
        String(36),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    ),
    Column(
        "media_asset_id",
        String(36),
        ForeignKey("media_assets.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    ),
    Column("state", String(32), nullable=False, index=True),
    Column("progress", Float(), nullable=False),
    Column("created_at", String(40), nullable=False),
    Column("updated_at", String(40), nullable=False),
    Column("error_code", Text, nullable=True),
    # First time the job left QUEUED, when the current state began, and progress
    # inside that state (migration 0008); NULL for jobs that predate stage timing.
    Column("started_at", String(40), nullable=True),
    Column("stage_started_at", String(40), nullable=True),
    Column("stage_progress", Float(), nullable=True),
    CheckConstraint(
        "progress >= 0.0 AND progress <= 1.0",
        name="progress_bounded",
    ),
)

transcription_checkpoints = Table(
    "transcription_checkpoints",
    metadata,
    Column("id", String(36), primary_key=True),
    Column(
        "job_id",
        String(36),
        ForeignKey("transcription_jobs.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    ),
    Column("chunk_index", BigInteger, nullable=False),
    Column("process_start_ms", BigInteger, nullable=False),
    Column("process_end_ms", BigInteger, nullable=False),
    Column("owned_start_ms", BigInteger, nullable=False),
    Column("owned_end_ms", BigInteger, nullable=False),
    Column("provider_id", Text, nullable=False),
    Column("model_id", Text, nullable=False),
    Column("model_source", Text, nullable=True),
    Column("model_revision", Text, nullable=True),
    Column("requested_language", Text, nullable=True),
    Column("segments_json", Text, nullable=False),
    Column("language", Text, nullable=True),
    Column("progress", Float(), nullable=False),
    Column("job_progress", Float(), nullable=False),
    Column("completed_at", String(40), nullable=False),
    Column("plan_version", Integer, nullable=False, server_default="1"),
    CheckConstraint("plan_version >= 1", name="plan_version_positive"),
    CheckConstraint("chunk_index >= 0", name="chunk_index_non_negative"),
    CheckConstraint("process_start_ms >= 0", name="process_start_non_negative"),
    CheckConstraint(
        "process_start_ms <= owned_start_ms",
        name="process_contains_owned_start",
    ),
    CheckConstraint("owned_start_ms < owned_end_ms", name="owned_offsets_increasing"),
    CheckConstraint(
        "owned_end_ms <= process_end_ms",
        name="process_contains_owned_end",
    ),
    CheckConstraint("progress > 0.0 AND progress <= 1.0", name="progress_bounded"),
    CheckConstraint(
        "job_progress > 0.0 AND job_progress <= 1.0",
        name="job_progress_bounded",
    ),
    UniqueConstraint("job_id", "chunk_index", name="uq_checkpoint_job_chunk"),
)

transcription_job_selections = Table(
    "transcription_job_selections",
    metadata,
    Column(
        "job_id",
        String(36),
        ForeignKey("transcription_jobs.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column("option_id", Text, nullable=False),
    Column("provider_id", Text, nullable=False),
    Column("model_id", Text, nullable=False),
    Column("source", Text, nullable=True),
    Column("revision", Text, nullable=True),
    Column("language", Text, nullable=True),
    Column("model_json", Text, nullable=False),
    Column("execution_json", Text, nullable=True),
    Column("created_at", String(40), nullable=False),
    Column("diarization_json", Text, nullable=True),
    Column("diarization_error_code", Text, nullable=True),
    # Full QualityProfile JSON and the frozen glossary list (S13.01/S13.02);
    # NULL for jobs created before profiles existed.
    Column("profile_json", Text, nullable=True),
    Column("glossary_json", Text, nullable=True),
    # Optional style instruction for the ASR engine (migration 0008).
    Column("prompt", Text, nullable=True),
    # Range of the original this job transcribes, in ms (migration 0011); both
    # NULL means the whole recording.
    Column("clip_start_ms", BigInteger, nullable=True),
    Column("clip_end_ms", BigInteger, nullable=True),
)

# One queue per "transcribe project" request; its items are ordinary jobs
# (migration 0011, ADR-0015). ``skipped_json`` lists ``{media_asset_id, reason}``.
transcription_queues = Table(
    "transcription_queues",
    metadata,
    Column("id", String(36), primary_key=True),
    Column(
        "project_id",
        String(36),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    ),
    Column("created_at", String(40), nullable=False),
    Column("skipped_json", Text, nullable=False),
)

transcription_queue_items = Table(
    "transcription_queue_items",
    metadata,
    Column(
        "queue_id",
        String(36),
        ForeignKey("transcription_queues.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column("position", Integer, primary_key=True, autoincrement=False),
    Column(
        "job_id",
        String(36),
        ForeignKey("transcription_jobs.id", ondelete="CASCADE"),
        nullable=False,
    ),
    UniqueConstraint("job_id"),
    CheckConstraint("position >= 0", name="position_non_negative"),
)

project_glossaries = Table(
    "project_glossaries",
    metadata,
    Column(
        "project_id",
        String(36),
        ForeignKey("projects.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column("terms_json", Text, nullable=False),
    Column("updated_at", String(40), nullable=False),
)

# Speech synthesis (migration 0009, ADR-0010). The request columns are a flat copy
# of ``SynthesisRequest`` so a finished job stays reproducible and listable.
synthesis_jobs = Table(
    "synthesis_jobs",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("state", String(32), nullable=False),
    Column("chunks_done", Integer, nullable=False),
    Column("chunks_total", Integer, nullable=False),
    Column("created_at", String(40), nullable=False),
    Column("updated_at", String(40), nullable=False),
    Column("started_at", String(40), nullable=True),
    Column("error_code", Text, nullable=True),
    Column("text", Text, nullable=False),
    Column("provider_id", Text, nullable=False),
    Column("model_id", Text, nullable=False),
    Column("model_revision", Text, nullable=True),
    Column("voice_id", Text, nullable=False),
    Column("language", Text, nullable=True),
    Column("speed", Float(), nullable=False),
    Column("output_format", String(32), nullable=False),
    # Identity of the rendered audio (migration 0010); NULL only for legacy rows
    # whose request no longer validates.
    Column("request_hash", String(64), nullable=True),
    CheckConstraint("chunks_total >= 1", name="chunks_total_positive"),
    CheckConstraint(
        "chunks_done >= 0 AND chunks_done <= chunks_total",
        name="chunks_done_bounded",
    ),
    # Serves the history (newest first) and the restart recovery scan.
    Index("ix_synthesis_jobs_state_created_at", "state", "created_at"),
    # Serves the reuse lookup of an identical request.
    Index("ix_synthesis_jobs_request_hash_state", "request_hash", "state"),
)

synthesized_audio = Table(
    "synthesized_audio",
    metadata,
    Column(
        "job_id",
        String(36),
        ForeignKey("synthesis_jobs.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    # Relative to V's synthesis storage; never an absolute host path.
    Column("relative_path", Text, nullable=False),
    Column("duration_ms", BigInteger, nullable=False),
    Column("sample_rate", Integer, nullable=False),
    Column("chunk_count", Integer, nullable=False),
    Column("size_bytes", BigInteger, nullable=False),
    Column("sha256", String(64), nullable=False),
    CheckConstraint("duration_ms > 0", name="duration_ms_positive"),
    CheckConstraint("sample_rate > 0", name="sample_rate_positive"),
    CheckConstraint("chunk_count > 0", name="chunk_count_positive"),
    CheckConstraint("size_bytes > 0", name="size_bytes_positive"),
)

__all__ = [
    "library_folder_assignments",
    "library_folders",
    "media_assets",
    "metadata",
    "project_glossaries",
    "projects",
    "recording_trash",
    "segments",
    "speaker_turns",
    "speakers",
    "synthesis_jobs",
    "synthesized_audio",
    "transcription_checkpoints",
    "transcription_job_selections",
    "transcription_jobs",
    "transcription_queue_items",
    "transcription_queues",
    "transcripts",
    "words",
]

# Virtual library organization does not alter physical project ownership.
library_folders = Table(
    "library_folders",
    metadata,
    Column("id", String(36), primary_key=True),
    Column("name", Text, nullable=False),
    Column("name_key", Text, nullable=False, unique=True),
    Column(
        "upload_project_id",
        String(36),
        ForeignKey("projects.id", ondelete="RESTRICT"),
        nullable=False,
        unique=True,
    ),
    # A subfolder's parent. Enforced by the use case, not by a foreign key, so
    # the column could be added without rebuilding the table (ADR-0016).
    Column("parent_id", String(36), nullable=True),
)
library_folder_assignments = Table(
    "library_folder_assignments",
    metadata,
    Column(
        "media_asset_id",
        String(36),
        ForeignKey("media_assets.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column(
        "folder_id",
        String(36),
        ForeignKey("library_folders.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    ),
)

# A recording in the trash is hidden from the library until it is restored or
# erased for good (migration 0014). Erasing the recording removes its row.
recording_trash = Table(
    "recording_trash",
    metadata,
    Column(
        "media_asset_id",
        String(36),
        ForeignKey("media_assets.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column("trashed_at", String(40), nullable=False),
)
