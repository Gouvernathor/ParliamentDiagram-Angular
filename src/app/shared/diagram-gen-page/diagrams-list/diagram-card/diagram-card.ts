import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    linkedSignal,
    signal,
} from "@angular/core";
import { form, FormField } from "@angular/forms/signals";
import { MatButtonModule } from "@angular/material/button";
import { MatExpansionModule } from "@angular/material/expansion";
import { MatFormFieldModule } from "@angular/material/form-field";
import { MatInputModule } from "@angular/material/input";
import { MatProgressSpinnerModule } from "@angular/material/progress-spinner";
import { MatTooltipModule } from "@angular/material/tooltip";
import { ApiErrors } from "@gouvernathor/m3api";
import { Contents } from "../../../contents.directive";
import { diagramToBlob, downloadDiagram } from "../../../download";
import { SESSION_SERVICE } from "../../../oauth/conditional-inject";
import type { Warnings } from "../../../oauth/session.service.js";
import { Diagram, WikipediaDiagramService } from "../../wikipedia-diagram.service";

type Result = {
    readonly filename: string;
} & ({
    readonly success: true;
    readonly href: string;
} | {
    readonly success: false;
    readonly messages: Errors | readonly Message[];
    readonly retryIgnoreWarnings: boolean;
});

type Errors = {
    readonly errors: string[];
};

type Message = {
    readonly kind: "badfilename";
    readonly badfilename: string;
} | {
    readonly kind: "exists";
    readonly filename: string;
    readonly href: string;
    readonly isDefault: boolean;
    readonly identical: boolean;
    readonly nDupVersions: number;
} | {
    readonly kind: "was-deleted";
    readonly filename: string;
} | {
    readonly kind: "duplicate";
    readonly archived: false;
    readonly files: readonly {
        readonly filename: string;
        readonly href: string;
    }[];
} | {
    readonly kind: "duplicate";
    readonly archived: true;
    readonly filename: string|null;
} | {
    readonly kind: "unknown";
    readonly key: string;
    readonly value: string;
};

const resultCache = new WeakMap<Diagram, Result>();

@Component({
    selector: "app-diagram-card",
    imports: [
        Contents,
        FormField,
        MatButtonModule, MatExpansionModule, MatInputModule, MatFormFieldModule, MatProgressSpinnerModule, MatTooltipModule,
    ],
    templateUrl: "./diagram-card.html",
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: "./diagram-card.scss",
})
export class DiagramCard {
    protected readonly sessionService = inject(SESSION_SERVICE);
    private readonly wikipediaDiagramService = inject(WikipediaDiagramService);

    readonly diagram = input.required<Diagram>();

    protected readonly preFilenameForm = form(signal({
        year: this.currentYear(),
        country: "",
        locality: "",
        bodyName: "",
    }));
    protected readonly fileName = linkedSignal(() => {
        const filenameElements: string[] = [];
        const filenameForm = this.preFilenameForm().value();
        if (filenameForm.country) {
            filenameElements.push(filenameForm.country);
        }
        if (filenameForm.locality) {
            filenameElements.push(filenameForm.locality);
        }
        if (filenameForm.bodyName) {
            filenameElements.push(filenameForm.bodyName);
        }
        if (filenameElements.length && filenameForm.year) {
            filenameElements.push(filenameForm.year.toString());
        }

        if (!filenameElements.length) {
            filenameElements.push("My_Parliament");
        }
        return (filenameElements.join("_") + ".svg").replace(" ", "_");
    });


    protected downloadDiagram() {
        downloadDiagram(this.diagram().svg);
    }

    protected readonly isUploading = linkedSignal<object|null>(() => {
        this.preFilenameForm().value(); // reset when that is updated
        return null;
    });

    protected readonly result = linkedSignal<Result|undefined>(() =>
        resultCache.get(this.diagram()));
    private setResult(result: Result, diagram = this.diagram()) {
        resultCache.set(diagram, result);
        this.result.set(result);
    }

    protected uploadMode = computed(() => {
        if (this.sessionService?.isLoggedIn()) {
            if (this.isUploading()) {
                return {
                    canUpload: false,
                };
            }

            const result = this.result();
            if (result != null && result.filename === this.fileName()) {
                if (result.success) {
                    return {
                        canUpload: false,
                        tooltip: "The file has already been uploaded",
                    };
                }

                /* if (!result.success && "errors" in result.messages) {
                    return {
                        canUpload: false,
                        tooltip: ,
                    };
                } */

                if (!result.success && result.retryIgnoreWarnings) {
                    return {
                        canUpload: true,
                        ignorewarnings: true,
                    };
                }
            }
            return {
                canUpload: true,
                ignorewarnings: false,
            };
        }
        return {
            canUpload: false,
            tooltip: "You must log in before doing that",
        };
    });
    protected async uploadDiagram() {
        const uploadMode = this.uploadMode();
        if (!uploadMode.canUpload) {
            return;
        }

        const uploadMarker = Object.create(null);
        this.isUploading.set(uploadMarker);

        const diagram = this.diagram();
        const filename = this.fileName();
        try {
            const result = await this.sessionService!.upload({
                filename,
                file: diagramToBlob(diagram.svg),
                description: this.wikipediaDiagramService.getDescription(diagram.legend),
                ignorewarnings: uploadMode.ignorewarnings,
            });

            if (result.upload?.result === "Success") {
                let href;
                try {
                    href = result.upload.imageinfo.descriptionurl;
                } catch (e) {
                    console.error(e);
                }
                href ||= makeHref(filename.replace(" ", "_"));

                this.setResult({ success: true, filename, href }, diagram);
            } else if (result.upload.warnings) {
                const warnings: Warnings = Object.assign(Object.create(null), result.upload.warnings);
                const messages: Message[] = [];
                let retryIgnoreWarnings = true;

                if ("badfilename" in warnings) {
                    messages.push({
                        kind: "badfilename",
                        badfilename: warnings["badfilename"]!,
                    });
                    retryIgnoreWarnings = false;
                    delete warnings["badfilename"];
                } else if ("exists" in warnings || "was-deleted" in warnings) {
                    if ("exists" in warnings) {
                        const filename = warnings["exists"]!;
                        const href = makeHref(filename);
                        const isDefault = filename.replace(" ", "_") === "My_Parliament.svg";
                        if ("no-change" in warnings || "nochange" in warnings) {
                            messages.push({
                                kind: "exists",
                                filename, href, isDefault,
                                identical: true,
                                nDupVersions: 0,
                            });
                            retryIgnoreWarnings = false;
                        } else {
                            let nDupVersions = 0;
                            if ("duplicateversions" in warnings) {
                                const dup = warnings["duplicateversions"]!;
                                nDupVersions = dup.length;
                            }
                            messages.push({
                                kind: "exists",
                                filename, href, isDefault,
                                identical: false,
                                nDupVersions,
                            });
                        }
                    } else {
                        messages.push({
                            kind: "was-deleted",
                            filename: warnings["was-deleted"]!,
                        });
                    }
                    delete warnings["exists"];
                    delete warnings["nochange"];
                    delete warnings["no-change"];
                    delete warnings["duplicateversions"];
                    delete warnings["was-deleted"];
                }
                if ("duplicate" in warnings || "duplicate-archive" in warnings) {
                    if ("duplicate" in warnings) {
                        const filenames = warnings["duplicate"]!;
                        const files = filenames.map(fn => ({
                            filename: fn,
                            href: makeHref(fn),
                        }));
                        messages.push({
                            kind: "duplicate",
                            archived: false,
                            files,
                        });
                    }
                    if ("duplicate-archive" in warnings) {
                        // the boolean or is intentional : empty string becomes null
                        const filename = warnings["duplicate-archive"] || null;
                        messages.push({
                            kind: "duplicate",
                            archived: true,
                            filename,
                        });
                    }
                    delete warnings["duplicate"];
                    delete warnings["duplicate-archive"];
                }
                if (Object.keys(warnings).length) {
                    for (const key in warnings) {
                        const value = JSON.stringify(warnings[key]);
                        messages.push({
                            kind: "unknown",
                            key, value,
                        });
                    }
                }

                this.setResult({ success: false, filename, messages, retryIgnoreWarnings });
            }
        } catch (e) {
            let errors;
            if (e instanceof ApiErrors) {
                errors = e.errors.map(ee => `Error (code ${ee.code}): ${ee.text}`);
            } else {
                errors = [ String(e) ];
            }
            this.setResult({ success: false, filename, messages: { errors }, retryIgnoreWarnings: false }, diagram);
        } finally {
            if (this.isUploading() === uploadMarker) {
                this.isUploading.set(null);
            }
        }
    }

    private currentYear(): number {
        // @ts-ignore
        return globalThis.Temporal?.Now
            .plainDateISO().year ??
            (new Date()).getFullYear();
    }
}

function makeHref(filename: string) {
    return `https://commons.wikipedia.org/wiki/File:${filename}`;
}
