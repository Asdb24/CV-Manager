import { useEffect, useRef, useState } from "react";
import {
  Button,
  Checkbox,
  Field,
  Input,
  Select,
  StateNotice,
  Textarea,
} from "@cv/ui";
import { recommendationLabel } from "../format";
import type {
  Bounds,
  Criterion,
  Definition,
  JD,
  JobSource,
  Policy,
} from "@cv/api-client/position";

type Interval = Policy["intervals"][number];

function IntervalAuthor({
  onAdd,
  disabled,
  decimalCharacters,
}: {
  onAdd: (value: Interval) => void;
  disabled: boolean;
  decimalCharacters: number;
}) {
  const [lower, setLower] = useState("");
  const [upper, setUpper] = useState("");
  const [lowerEdge, setLowerEdge] = useState("");
  const [upperEdge, setUpperEdge] = useState("");
  const [label, setLabel] = useState("");
  return (
    <fieldset disabled={disabled} className="position-fields">
      <legend>Thêm khoảng khuyến nghị</legend>
      <Field label="Cận dưới chính xác">
        <Input
          value={lower}
          maxLength={decimalCharacters}
          inputMode="decimal"
          onChange={(_, d) => {
            setLower(d.value);
          }}
        />
      </Field>
      <Field label="Cận trên chính xác">
        <Input
          value={upper}
          maxLength={decimalCharacters}
          inputMode="decimal"
          onChange={(_, d) => {
            setUpper(d.value);
          }}
        />
      </Field>
      <Field label="Cận dưới có thuộc khoảng">
        <Select
          value={lowerEdge}
          onChange={(_, d) => {
            setLowerEdge(d.value);
          }}
        >
          <option value="">Chọn ranh giới</option>
          <option value="yes">Có</option>
          <option value="no">Không</option>
        </Select>
      </Field>
      <Field label="Cận trên có thuộc khoảng">
        <Select
          value={upperEdge}
          onChange={(_, d) => {
            setUpperEdge(d.value);
          }}
        >
          <option value="">Chọn ranh giới</option>
          <option value="yes">Có</option>
          <option value="no">Không</option>
        </Select>
      </Field>
      <Field label="Khuyến nghị của khoảng">
        <Select
          value={label}
          onChange={(_, d) => {
            setLabel(d.value);
          }}
        >
          <option value="">Chọn khuyến nghị</option>
          <option value="loai">{recommendationLabel("loai")}</option>
          <option value="xem_xet">{recommendationLabel("xem_xet")}</option>
          <option value="tot">{recommendationLabel("tot")}</option>
        </Select>
      </Field>
      <Button
        disabled={
          !lower ||
          !upper ||
          !lowerEdge ||
          !upperEdge ||
          !["loai", "xem_xet", "tot"].includes(label)
        }
        onClick={() => {
          if (label !== "loai" && label !== "xem_xet" && label !== "tot")
            return;
          onAdd({
            lower,
            upper,
            lower_closed: lowerEdge === "yes",
            upper_closed: upperEdge === "yes",
            recommendation: label,
          });
          setLower("");
          setUpper("");
          setLowerEdge("");
          setUpperEdge("");
          setLabel("");
        }}
      >
        Thêm khoảng
      </Button>
    </fieldset>
  );
}

function CriterionAuthor({
  value,
  change,
  sources,
  bounds,
  disabled,
}: {
  value: Criterion;
  change: (value: Criterion) => void;
  sources: JobSource[];
  bounds: Bounds;
  disabled: boolean;
}) {
  const update = (patch: Partial<Criterion>) => {
    change({ ...value, ...patch });
  };
  return (
    <fieldset disabled={disabled} className="criterion-author">
      <legend>{value.title || "Tiêu chí chưa đặt tên"}</legend>
      <div className="position-fields">
        <Field
          label="Mã tiêu chí ổn định"
          hint="Chữ thường không dấu, số và dấu gạch dưới; bắt đầu bằng chữ."
        >
          <Input
            value={value.key}
            onChange={(_, d) => {
              update({ key: d.value });
            }}
          />
        </Field>
        <Field label="Tên tiêu chí">
          <Input
            value={value.title}
            maxLength={bounds.text_characters}
            onChange={(_, d) => {
              update({ title: d.value });
            }}
          />
        </Field>
        <Field
          label="Trọng số chính xác"
          hint="Dùng dấu chấm cho phần thập phân. Tổng phải đúng 100."
        >
          <Input
            value={value.weight}
            maxLength={bounds.decimal_characters}
            inputMode="decimal"
            onChange={(_, d) => {
              update({ weight: d.value });
            }}
          />
        </Field>
        <Field label="Yêu cầu công việc">
          <Textarea
            value={value.description}
            maxLength={bounds.text_characters}
            onChange={(_, d) => {
              update({ description: d.value });
            }}
          />
        </Field>
        <Field label="Bằng chứng và cách xử lý thiếu dữ liệu">
          <Textarea
            value={value.evidence_requirement}
            maxLength={bounds.text_characters}
            onChange={(_, d) => {
              update({ evidence_requirement: d.value });
            }}
          />
        </Field>
        <Field label="Điều kiện bắt buộc">
          <Select
            value={value.mandatory?.kind ?? "none"}
            onChange={(_, d) => {
              if (d.value === "none") update({ mandatory: null });
              if (d.value === "evidence_present")
                update({ mandatory: { kind: "evidence_present" } });
              if (d.value === "minimum_level")
                update({ mandatory: { kind: "minimum_level", level: 1 } });
            }}
          >
            <option value="none">Không có điều kiện bắt buộc</option>
            <option value="evidence_present">Phải có bằng chứng</option>
            <option value="minimum_level">Phải đạt mức tối thiểu</option>
          </Select>
        </Field>
        {value.mandatory?.kind === "minimum_level" && (
          <Field label="Mức bắt buộc tối thiểu">
            <Select
              value={String(value.mandatory.level)}
              onChange={(_, d) => {
                update({
                  mandatory: { kind: "minimum_level", level: Number(d.value) },
                });
              }}
            >
              {[1, 2, 3, 4, 5].map((level) => (
                <option key={level} value={level}>
                  {level}
                </option>
              ))}
            </Select>
          </Field>
        )}
      </div>
      <fieldset>
        <legend>Nguồn của tiêu chí</legend>
        {sources.length === 0 && <p>Thêm nguồn công việc trước khi duyệt.</p>}
        {sources.map((source) => (
          <Checkbox
            key={source.id}
            label={`${source.title} (bản ${String(source.version)}, ${source.status === "approved" ? "đã duyệt" : "nháp"})`}
            checked={value.source_ids.includes(source.id)}
            onChange={(_, d) => {
              update({
                source_ids:
                  d.checked === true
                    ? [...value.source_ids, source.id]
                    : value.source_ids.filter((id) => id !== source.id),
              });
            }}
          />
        ))}
      </fieldset>
      <div className="level-authors">
        {value.levels.map((anchor, index) => (
          <Field key={anchor.level} label={`Mô tả mức ${String(anchor.level)}`}>
            <Textarea
              value={anchor.description}
              maxLength={bounds.text_characters}
              onChange={(_, d) => {
                update({
                  levels: value.levels.map((level, at) =>
                    at === index ? { ...level, description: d.value } : level,
                  ),
                });
              }}
            />
          </Field>
        ))}
      </div>
      <Checkbox
        label="Dùng các khoảng thời lượng theo tháng"
        checked={value.levels.some((level) => level.duration !== null)}
        onChange={(_, d) => {
          update({
            levels: value.levels.map((level) => ({
              ...level,
              duration:
                d.checked === true
                  ? {
                      unit: "months",
                      lower: "0",
                      upper: null,
                      lower_closed: true,
                      upper_closed: false,
                    }
                  : null,
            })),
          });
        }}
      />
      {value.levels.some((level) => level.duration !== null) && (
        <p>
          Nhập từng ranh giới chính xác; hệ thống kiểm tra chồng lấn khi lưu và
          duyệt.
        </p>
      )}
      {value.levels.map(
        (anchor, index) =>
          anchor.duration && (
            <div className="position-fields" key={anchor.level}>
              <Field label={`Mức ${String(anchor.level)}: từ tháng`}>
                <Input
                  value={anchor.duration.lower}
                  maxLength={bounds.decimal_characters}
                  inputMode="decimal"
                  onChange={(_, d) => {
                    update({
                      levels: value.levels.map((level, at) =>
                        at === index && level.duration
                          ? {
                              ...level,
                              duration: { ...level.duration, lower: d.value },
                            }
                          : level,
                      ),
                    });
                  }}
                />
              </Field>
              <Field
                label={`Mức ${String(anchor.level)}: đến tháng (trống là không giới hạn)`}
              >
                <Input
                  value={anchor.duration.upper ?? ""}
                  maxLength={bounds.decimal_characters}
                  inputMode="decimal"
                  onChange={(_, d) => {
                    update({
                      levels: value.levels.map((level, at) =>
                        at === index && level.duration
                          ? {
                              ...level,
                              duration: {
                                ...level.duration,
                                upper: d.value === "" ? null : d.value,
                              },
                            }
                          : level,
                      ),
                    });
                  }}
                />
              </Field>
              <Checkbox
                label={`Mức ${String(anchor.level)}: gồm cận dưới`}
                checked={anchor.duration.lower_closed}
                onChange={(_, d) => {
                  update({
                    levels: value.levels.map((level, at) =>
                      at === index && level.duration
                        ? {
                            ...level,
                            duration: {
                              ...level.duration,
                              lower_closed: d.checked === true,
                            },
                          }
                        : level,
                    ),
                  });
                }}
              />
              <Checkbox
                label={`Mức ${String(anchor.level)}: gồm cận trên`}
                checked={anchor.duration.upper_closed}
                onChange={(_, d) => {
                  update({
                    levels: value.levels.map((level, at) =>
                      at === index && level.duration
                        ? {
                            ...level,
                            duration: {
                              ...level.duration,
                              upper_closed: d.checked === true,
                            },
                          }
                        : level,
                    ),
                  });
                }}
              />
            </div>
          ),
      )}
    </fieldset>
  );
}

export function RubricForm({
  value,
  change,
  jds,
  sources,
  bounds,
  disabled,
  initialDefinition = null,
}: {
  value: Definition;
  change: (value: Definition) => void;
  jds: JD[];
  sources: JobSource[];
  bounds: Bounds;
  disabled: boolean;
  /** A draft the rubric assistant proposed: it replaces the form's content once, when a new
   * one is given, and the form says it still needs staff review. */
  initialDefinition?: Definition | null;
}) {
  const update = (patch: Partial<Definition>) => {
    change({ ...value, ...patch });
  };
  const prefilled = useRef<Definition | null>(null);
  useEffect(() => {
    if (initialDefinition === null || prefilled.current === initialDefinition)
      return;
    prefilled.current = initialDefinition;
    change(structuredClone(initialDefinition));
  }, [initialDefinition, change]);
  return (
    <fieldset disabled={disabled} className="rubric-author">
      <legend>Bộ tiêu chí đánh giá</legend>
      {initialDefinition && (
        <StateNotice kind="info" title="Bản nháp do AI đề xuất — cần duyệt">
          <p>
            Đọc và sửa từng tiêu chí, trọng số, nguồn và chính sách khuyến nghị
            trước khi lưu hay duyệt. AI không lưu và không duyệt bộ tiêu chí.
          </p>
        </StateNotice>
      )}
      <div className="position-fields">
        <Field label="Tên bộ tiêu chí">
          <Input
            value={value.title}
            maxLength={bounds.text_characters}
            onChange={(_, d) => {
              update({ title: d.value });
            }}
          />
        </Field>
        <Field label="JD được tham chiếu">
          <Select
            value={value.jd_id}
            onChange={(_, d) => {
              update({ jd_id: d.value });
            }}
          >
            <option value="">Chọn một bản JD</option>
            {jds.map((jd) => (
              <option key={jd.id} value={jd.id}>
                JD {jd.version} (
                {jd.status === "approved" ? "đã duyệt" : "nháp"})
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Mã cấu hình chấm điểm dự kiến"
          hint="Chỉ ghi nhận để tham chiếu. Điểm luôn do hệ thống tính từ mức nhân viên đã chấm."
        >
          <Input
            value={value.declared_engine?.profile_reference ?? ""}
            maxLength={bounds.text_characters}
            onChange={(_, d) => {
              update({
                declared_engine: d.value
                  ? {
                      profile_reference: d.value,
                      rating_contract: "ordinal-1-5-unknown-v1",
                      execution_state: "unqualified",
                    }
                  : null,
              });
            }}
          />
        </Field>
      </div>
      <p>
        Mức 1 đến 5; thiếu căn cứ thì để mức Chưa rõ, không tính là 0. Nếu tiêu
        chí có trọng số lớn hơn 0 chưa có mức đánh giá thì chưa có điểm tổng.
        Tổng trọng số phải đúng 100. Hệ thống tính tổng điểm từ mức nhân viên đã
        chấm.
      </p>
      {value.criteria.map((criterion, index) => (
        <section key={index}>
          <CriterionAuthor
            value={criterion}
            change={(next) => {
              update({
                criteria: value.criteria.map((item, at) =>
                  at === index ? next : item,
                ),
              });
            }}
            sources={sources}
            bounds={bounds}
            disabled={disabled}
          />
          <div className="position-actions">
            <Button
              disabled={index === 0}
              onClick={() => {
                const next = [...value.criteria];
                const previous = next[index - 1],
                  current = next[index];
                if (!previous || !current) return;
                [next[index - 1], next[index]] = [current, previous];
                update({ criteria: next });
              }}
            >
              Đưa lên
            </Button>
            <Button
              onClick={() => {
                update({
                  criteria: value.criteria.filter((_, at) => at !== index),
                });
              }}
            >
              Bỏ tiêu chí
            </Button>
          </div>
        </section>
      ))}
      <Button
        disabled={value.criteria.length >= bounds.criteria_limit}
        onClick={() => {
          update({
            criteria: [
              ...value.criteria,
              {
                key: "",
                title: "",
                description: "",
                feature_kind: "job_requirement",
                weight: "0",
                levels: [1, 2, 3, 4, 5].map((level) => ({
                  level,
                  description: "",
                  duration: null,
                })),
                evidence_requirement: "",
                source_ids: [],
                mandatory: null,
              },
            ],
          });
        }}
      >
        Thêm tiêu chí
      </Button>
      <fieldset>
        <legend>Chính sách khuyến nghị do nhân viên khai báo</legend>
        <Field label="Khi không đạt điều kiện bắt buộc">
          <Select
            value={value.policy?.mandatory_fail ?? ""}
            onChange={(_, d) => {
              if (d.value === "loai" || d.value === "xem_xet")
                update({
                  policy: {
                    intervals: value.policy?.intervals ?? [],
                    mandatory_fail: d.value,
                    mandatory_unknown: "pending",
                    weighted_unknown: "pending",
                    precedence:
                      "missing_policy_then_unknown_then_mandatory_fail_then_exact_interval",
                    missing_policy: "pending",
                  },
                });
            }}
          >
            <option value="">Chưa có chính sách</option>
            <option value="loai">Khuyến nghị loại</option>
            <option value="xem_xet">Khuyến nghị xem xét</option>
          </Select>
        </Field>
        <p>
          Thiếu chính sách, tiêu chí có trọng số chưa xác định hoặc điều kiện
          bắt buộc chưa rõ đều chờ xem xét. Khuyến nghị không tự thay đổi giai
          đoạn tuyển dụng.
        </p>
        {value.policy && (
          <>
            <ol className="policy-intervals">
              {value.policy.intervals.map((interval, index) => (
                <li key={index}>
                  {interval.lower_closed ? "[" : "("}
                  {interval.lower}; {interval.upper}
                  {interval.upper_closed ? "]" : ")"}:{" "}
                  {recommendationLabel(interval.recommendation)}{" "}
                  <Button
                    onClick={() => {
                      if (value.policy)
                        update({
                          policy: {
                            ...value.policy,
                            intervals: value.policy.intervals.filter(
                              (_, at) => at !== index,
                            ),
                          },
                        });
                    }}
                  >
                    Bỏ khoảng {index + 1}
                  </Button>
                </li>
              ))}
            </ol>
            <IntervalAuthor
              decimalCharacters={bounds.decimal_characters}
              disabled={
                disabled ||
                value.policy.intervals.length >= bounds.interval_limit
              }
              onAdd={(interval) => {
                if (value.policy)
                  update({
                    policy: {
                      ...value.policy,
                      intervals: [...value.policy.intervals, interval],
                    },
                  });
              }}
            />
          </>
        )}
      </fieldset>
    </fieldset>
  );
}
